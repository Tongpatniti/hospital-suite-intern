const { Client } = require('pg');
const dotenv = require('dotenv');
dotenv.config({ path: '.env', quiet: true });
const c = new Client({ user: process.env.DB_USER, password: process.env.DB_PASSWORD, host: process.env.DB_HOST, port: parseInt(process.env.DB_PORT||'5432'), database: process.env.DB_DATABASE });
c.connect().then(async () => {
  const { rows } = await c.query(`SELECT name, SUM(n)::int AS total FROM (
     SELECT vendor_name AS name, COUNT(*)::int AS n FROM repair_externals WHERE vendor_name IS NOT NULL AND vendor_name <> '' GROUP BY vendor_name
     UNION ALL
     SELECT suggested_vendor AS name, COUNT(*)::int AS n FROM repair_externals WHERE suggested_vendor IS NOT NULL AND suggested_vendor <> '' GROUP BY suggested_vendor
     UNION ALL
     SELECT o.name AS name, 1::int AS n FROM organizations o WHERE o.type='vendor' AND o.is_active=TRUE AND EXISTS (SELECT 1 FROM assets a WHERE a.vendor_id=o.org_id)
  ) v GROUP BY name ORDER BY total DESC, name`);
  console.log('vendor count:', rows.length);
  rows.forEach((r,i)=>console.log(i+1, JSON.stringify(r.name), r.total));
  await c.end();
}).catch(e=>{ console.error('ERR', e.message); process.exit(1);});
