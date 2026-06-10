import Database from 'better-sqlite3';
const db = new Database('./data/adelproject.db');
const rows = db.prepare(`
  SELECT request_payload
  FROM network_captures
  WHERE url LIKE '%ortb/stats/ad%'
  ORDER BY id DESC LIMIT 50
`).all();
const seen = new Set();
for (const r of rows) {
  if (!r.request_payload) continue;
  try {
    const p = JSON.parse(r.request_payload);
    const key = JSON.stringify(p.Columns) + JSON.stringify(p.Order);
    if (seen.has(key)) continue;
    seen.add(key);
    console.log('Columns:', p.Columns.join(', '));
    console.log('Order:', JSON.stringify(p.Order));
    console.log('---');
  } catch { /* */ }
}
