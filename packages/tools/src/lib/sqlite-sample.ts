/** A small made-up database for trying the SQLite viewer: tables, a view, an index and a trigger. */
import { loadSqlite } from './sqlite';

const SQL = `
CREATE TABLE dishes (id INTEGER PRIMARY KEY, name TEXT NOT NULL, price REAL NOT NULL, vegetarian INTEGER DEFAULT 1);
CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT UNIQUE, city TEXT, note TEXT);
CREATE TABLE orders (
	id INTEGER PRIMARY KEY,
	customer_id INTEGER NOT NULL REFERENCES customers (id),
	dish_id INTEGER NOT NULL REFERENCES dishes (id),
	quantity INTEGER NOT NULL CHECK (quantity > 0),
	ordered_on TEXT NOT NULL
);
CREATE INDEX orders_by_day ON orders (ordered_on);
CREATE VIEW sales_by_dish AS
	SELECT dishes.name AS dish, sum(quantity) AS sold, round(sum(quantity * price), 2) AS revenue
	FROM orders JOIN dishes ON dishes.id = dish_id
	GROUP BY dishes.id ORDER BY revenue DESC;
CREATE TRIGGER no_free_dishes BEFORE INSERT ON dishes WHEN NEW.price <= 0
BEGIN SELECT raise(ABORT, 'Every dish needs a price'); END;
INSERT INTO dishes (name, price, vegetarian) VALUES
	('Masala dosa', 90, 1), ('Paneer thali', 220, 1), ('Egg curry', 160, 0), ('Curd rice', 70, 1), ('Fish fry', 240, 0);
INSERT INTO customers (name, phone, city, note) VALUES
	('Asha Kulkarni', '+91 98765 43210', 'Pune', NULL), ('Imran Shaikh', '+91 98220 11223', 'Mumbai', 'Calls first'),
	('Meena Iyer', '044 2345 6789', 'Chennai', ''), ('रवि शर्मा', '09876501234', 'नागपुर', NULL);
WITH RECURSIVE n (i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 249)
INSERT INTO orders (customer_id, dish_id, quantity, ordered_on)
	SELECT 1 + i * 7 % 4, 1 + i * 11 % 5, 1 + i % 3, date('2026-01-01', '+' || (i / 4) || ' days') FROM n;
`;

export async function sampleDatabase(): Promise<Blob> {
	const sqlite3 = (await loadSqlite()) as unknown as {
		oo1: { DB: new (name: string, mode: string) => { exec(sql: string): void; close(): void } };
		capi: { sqlite3_js_db_export(db: unknown): Uint8Array<ArrayBuffer> };
	};
	const db = new sqlite3.oo1.DB(':memory:', 'c');
	try {
		db.exec(SQL);
		return new Blob([sqlite3.capi.sqlite3_js_db_export(db)], { type: 'application/vnd.sqlite3' });
	} finally {
		db.close();
	}
}
