import { db, transaction } from "./connection.js";
export { db, transaction };
import { seedProducts } from "../modules/products/seed.js";
import { additionalDrinks } from "../modules/products/drinks.js";
import type { Coupon, Order, Product, Review } from "@pizza-house/shared/types";

await db.exec(`
  CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'customer');
  CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS coupons (code TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), request_key TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(user_id, request_key));
  CREATE TABLE IF NOT EXISTS reviews (id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id), user_id TEXT NOT NULL REFERENCES users(id), data TEXT NOT NULL, UNIQUE(product_id, user_id));
  CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id);
  CREATE INDEX IF NOT EXISTS reviews_product ON reviews(product_id);
  CREATE TABLE IF NOT EXISTS customer_profiles (user_id TEXT PRIMARY KEY REFERENCES users(id), data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS loyalty (event TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), amount INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS auth_tokens (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS verified_emails (user_id TEXT PRIMARY KEY REFERENCES users(id));
  CREATE TABLE IF NOT EXISTS notifications (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), order_id TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, channel TEXT NOT NULL, payload TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL DEFAULT 0);
`);
if (!(await db.prepare("SELECT id FROM products LIMIT 1").get())) {
  const offer: Coupon = {
    code: "HOUSE10",
    percent: 10,
    minimum: 800,
    active: true,
  };
  await db.batch([
    ...seedProducts.map((product) => ({
      sql: "INSERT OR IGNORE INTO products VALUES (?, ?)",
      args: [product.id, JSON.stringify(product)],
    })),
    {
      sql: "INSERT OR IGNORE INTO coupons VALUES (?, ?)",
      args: [offer.code, JSON.stringify(offer)],
    },
  ]);
}
// Add new demo products once, also for databases created before combos existed.
const extras: Product[] = [
  {
    id: "lemon-drink",
    name: "Lemon cooler",
    category: "Drinks",
    description: "A refreshing lemon drink, served chilled.",
    price: 120,
    ingredients: "Water, lemon juice, sugar",
    serving: "330 ml",
    diet: "Plant based",
    image: "/images/lemon-cooler.jpg",
    allergens: "Prepared in a shared kitchen",
    storage: "Keep chilled",
    shelfLife: "Consume on the day of delivery",
    stock: 50,
    active: true,
    rating: 0,
    reviewCount: 0,
  },
  {
    id: "pizza-combo",
    name: "Pizza night combo",
    category: "Combos",
    description:
      "A house margherita, golden fries and two lemon coolers. Bundle price: BDT 840.",
    price: 840,
    ingredients: "House margherita, fries, 2 lemon coolers",
    serving: "Serves 2",
    diet: "Vegetarian",
    image: "/images/pizza-pizza.jpg",
    allergens: "Contains wheat and dairy; shared kitchen",
    storage: "Enjoy hot; keep drinks chilled",
    shelfLife: "Consume on the day of delivery",
    stock: 0,
    active: true,
    rating: 0,
    reviewCount: 0,
    bundle: [
      { id: "pizza", qty: 1 },
      { id: "fries", qty: 1 },
      { id: "lemon-drink", qty: 2 },
    ],
  },
];
await db.exec("CREATE TABLE IF NOT EXISTS migrations (id TEXT PRIMARY KEY)");
if (
  !(await db
    .prepare("SELECT id FROM migrations WHERE id = 'customer-extras-v1'")
    .get())
) {
  await transaction(async () => {
    await db.batch(
      extras.map((product) => ({
        sql: "INSERT OR IGNORE INTO products VALUES (?,?)",
        args: [product.id, JSON.stringify(product)],
      })),
    );
    await db
      .prepare("INSERT OR IGNORE INTO migrations VALUES ('customer-extras-v1')")
      .run();
  });
}
// Upgrade the original illustration without overwriting merchant-selected images.
if (
  !(await db
    .prepare("SELECT id FROM migrations WHERE id = 'lemon-cooler-photo-v1'")
    .get())
) {
  await transaction(async () => {
    await db
      .prepare(
        "UPDATE products SET data = json_set(data, '$.image', ?) WHERE id = ? AND json_extract(data, '$.image') = ?",
      )
      .run(
        "/images/lemon-cooler.jpg",
        "lemon-drink",
        "/images/lemon-cooler.svg",
      );
    await db
      .prepare(
        "INSERT OR IGNORE INTO migrations VALUES ('lemon-cooler-photo-v1')",
      )
      .run();
  });
}
if (
  !(await db
    .prepare("SELECT id FROM migrations WHERE id = 'soft-drinks-v1'")
    .get())
) {
  await transaction(async () => {
    await db.batch(
      additionalDrinks.map((product) => ({
        sql: "INSERT OR IGNORE INTO products VALUES (?,?)",
        args: [product.id, JSON.stringify(product)],
      })),
    );
    await db
      .prepare("INSERT OR IGNORE INTO migrations VALUES ('soft-drinks-v1')")
      .run();
  });
}
export async function getProducts(): Promise<Product[]> {
  const products = (await db.prepare("SELECT data FROM products").all()).map(
    (row) => JSON.parse(String(row.data)) as Product,
  );
  const reviews = await getReviews();
  return products.map((p) => {
    const ratings = reviews.filter((r) => r.productId === p.id);
    return {
      ...p,
      ...(p.bundle?.length
        ? {
            stock: Math.min(
              ...p.bundle.map((part) => {
                const component = products.find(
                  (product) =>
                    product.id === part.id &&
                    product.active &&
                    !product.bundle?.length,
                );
                return component ? Math.floor(component.stock / part.qty) : 0;
              }),
            ),
          }
        : {}),
      reviewCount: ratings.length,
      rating: ratings.length
        ? ratings.reduce((sum, r) => sum + r.rating, 0) / ratings.length
        : 0,
    };
  });
}
export async function saveProduct(product: Product) {
  await db
    .prepare(
      "INSERT INTO products VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
    )
    .run(product.id, JSON.stringify(product));
}
export async function getCoupons(): Promise<Coupon[]> {
  return (await db.prepare("SELECT data FROM coupons").all()).map(
    (row) => JSON.parse(String(row.data)) as Coupon,
  );
}
export async function getReviews(): Promise<Review[]> {
  return (
    await db.prepare("SELECT data FROM reviews ORDER BY rowid DESC").all()
  ).map((row) => JSON.parse(String(row.data)) as Review);
}
export async function getOrders(userId?: string): Promise<Order[]> {
  const rows = userId
    ? await db
        .prepare(
          "SELECT data FROM orders WHERE user_id = ? ORDER BY rowid DESC",
        )
        .all(userId)
    : await db.prepare("SELECT data FROM orders ORDER BY rowid DESC").all();
  return rows.map((row) => JSON.parse(String(row.data)) as Order);
}
export async function getOrder(id: string): Promise<Order | undefined> {
  const row = await db.prepare("SELECT data FROM orders WHERE id = ?").get(id);
  return row ? (JSON.parse(String(row.data)) as Order) : undefined;
}
export async function saveOrder(order: Order) {
  const previous = await getOrder(order.id);
  await db
    .prepare("UPDATE orders SET data = ? WHERE id = ?")
    .run(JSON.stringify(order), order.id);
  if (previous?.status !== order.status) await recordOrderNotification(order);
}

export async function recordOrderNotification(order: Order) {
  const id = `${order.id}:${order.status}`;
  const status =
    order.fulfillment === "pickup" && order.status === "out_for_delivery"
      ? "ready for pickup"
      : order.status.replaceAll("_", " ");
  const message = `Order ${order.id}: ${status}.`;
  const inserted = await db
    .prepare(
      "INSERT OR IGNORE INTO notifications (id,user_id,order_id,message,created_at) VALUES (?,?,?,?,?)",
    )
    .run(id, order.userId, order.id, message, new Date().toISOString());
  if (!inserted.changes) return;
  const row = await db
    .prepare("SELECT data FROM customer_profiles WHERE user_id = ?")
    .get(order.userId);
  const preferences = row ? JSON.parse(String(row.data)).preferences : {};
  const user = (await db
    .prepare("SELECT email FROM users WHERE id = ?")
    .get(order.userId))!;
  for (const channel of ["email", "sms"] as const) {
    if (!preferences?.[channel]) continue;
    const to = channel === "email" ? String(user.email) : preferences.phone;
    if (
      channel === "email" &&
      !(await db
        .prepare("SELECT user_id FROM verified_emails WHERE user_id = ?")
        .get(order.userId))
    )
      continue;
    if (!to) continue;
    await db
      .prepare(
        "INSERT OR IGNORE INTO outbox (id,channel,payload) VALUES (?,?,?)",
      )
      .run(
        `${id}:${channel}`,
        channel,
        JSON.stringify({
          to,
          expiresAt: Date.now() + 86_400_000,
          subject: "Pizza House order update",
          text: message,
          orderId: order.id,
        }),
      );
  }
}
