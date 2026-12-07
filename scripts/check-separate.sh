#!/bin/bash
# Checks on the DEPLOYED IMAGE, over a COPY of the live database, that the amounts are separate
# (teacher / meals) and that payments go to the right pocket. Production is not touched.
set -e
J=/tmp/c1s.jar
C=c1verify
PORT=8097
L=2026-11
PW=verific123x

rm -rf /tmp/c1verify; mkdir -p /tmp/c1verify/data
docker exec -e NODE_PATH=/app/node_modules -w /app clasa1 node -e "
  const D=require('better-sqlite3');const db=new D('/app/data/clasa1.db');
  db.backup('/tmp/verify-copy.db').then(()=>{}).catch(e=>{console.error(e);process.exit(1)});"
docker cp clasa1:/tmp/verify-copy.db /tmp/c1verify/data/clasa1.db
docker exec clasa1 rm -f /tmp/verify-copy.db
sudo chown -R 1000:1000 /tmp/c1verify
docker rm -f $C >/dev/null 2>&1 || true
docker run -d --name $C -p 127.0.0.1:$PORT:8099 \
  -e BASE_PATH=/clasa1 -e DB_PATH=/app/data/clasa1.db -e CONFIG_PATH=/app/config/config.json \
  -e SESSION_SECRET=verificare -e TZ=Europe/Bucharest \
  -v /tmp/c1verify/data:/app/data -v /opt/clasa1/config:/app/config:ro clasa1:1 >/dev/null
sleep 3

# in the COPY: a known password for the teacher and for a parent made collector
docker exec -i $C sh -c 'cat > /tmp/pregatire.js' <<'EOF'
const { openDb } = require('/app/src/db');
const auth = require('/app/src/auth');
(async () => {
  const db = openDb(process.env.DB_PATH);
  const h = await auth.hashParola('verific123x');
  db.prepare("UPDATE users SET password_hash = ?, temporary_password = 0 WHERE username = 'invatatoare'").run(h);
  const p = db.prepare("SELECT * FROM users WHERE role = 'parent' LIMIT 1").get();
  if (p) {
    db.prepare('UPDATE users SET password_hash = ?, temporary_password = 0, collector = 1 WHERE id = ?').run(h, p.id);
    console.log('test collector: ' + p.username);
  } else {
    console.log('WARNING: there is no parent account in the copy');
  }
  // one meal ordered, so there is also an amount in the meal pocket
  const child = db.prepare('SELECT id FROM children ORDER BY id LIMIT 1').get();
  db.prepare("UPDATE attendance SET meal_order = 1 WHERE child_id = ? AND date = (SELECT MAX(date) FROM attendance WHERE child_id = ?)").run(child.id, child.id);
  console.log('meal marked for child ' + copil.id);
})();
EOF
docker exec -e NODE_PATH=/app/node_modules -w /app $C node /tmp/pregatire.js

login() { curl -s -c $J -o /dev/null -w '%{http_code}' -X POST -d "utilizator=$1&parola=$PW" http://127.0.0.1:$PORT/clasa1/login; }
csrf() { curl -s -b $J "http://127.0.0.1:$PORT/clasa1/$1" | sed -n 's/.*data-csrf="\([^"]*\)".*/\1/p' | head -1; }

echo "== teacher login: $(login invatatoare) =="
C1=$(csrf "facturi?luna=$L")
echo "-- Invoices on the copy (month $L) --"
curl -s -b $J "http://127.0.0.1:$PORT/clasa1/facturi?luna=$L" | sed 's/<[^>]*>/ /g' | tr -s ' \n' ' \n' | grep -E "Învățătoare|Masă|Total lună|lei|undefined|NaN" | head -12

echo "-- Closing the month in the copy --"
curl -s -b $J -H 'content-type: application/json' -H "x-csrf-token: $C1" -d "{\"luna\":\"$L\"}" http://127.0.0.1:$PORT/clasa1/api/inchide-luna | head -c 200; echo

echo "-- Payments: cash on afterschool for the first child --"
FACT=$(docker exec -e NODE_PATH=/app/node_modules -w /app $C node -e "
  const D=require('better-sqlite3');const db=new D('/app/data/clasa1.db');
  const f=db.prepare(\"select f.*, c.name from invoices f join children c on c.id=f.child_id where f.month=? order by c.name limit 1\").get('$L');
  console.log(f.id+','+f.total_afterschool+','+f.total_food);")
FID=$(echo $FACT | cut -d, -f1)
echo "   invoice $FID (afterschool $(echo $FACT|cut -d, -f2), meals $(echo $FACT|cut -d, -f3))"
curl -s -b $J -H 'content-type: application/json' -H "x-csrf-token: $C1" \
  -d "{\"invoiceId\":$FID,\"amount\":50,\"method\":\"cash\",\"category\":\"teacher\"}" \
  http://127.0.0.1:$PORT/clasa1/api/plata; echo

echo "-- Payments: trying to pay the meal beyond its balance --"
curl -s -b $J -H 'content-type: application/json' -H "x-csrf-token: $C1" \
  -d "{\"invoiceId\":$FID,\"amount\":9999,\"method\":\"cash\",\"category\":\"meal\"}" \
  http://127.0.0.1:$PORT/clasa1/api/plata; echo

echo "-- The teacher's Payments screen --"
curl -s -b $J "http://127.0.0.1:$PORT/clasa1/plati?luna=$L" | sed 's/<[^>]*>/ /g' | tr -s ' \n' ' \n' | grep -E "Afterschool ·|Masă ·|de încasat|undefined|NaN" | head -10

echo "-- Printable report --"
curl -s -b $J "http://127.0.0.1:$PORT/clasa1/facturi/print?luna=$L" | sed 's/<[^>]*>/ /g' | tr -s ' \n' ' \n' | grep -E "Total de dat|Total de plătit|Total general|undefined|NaN" | head -5

echo "== collector parent login =="
rm -f $J
COL=$(docker exec -e NODE_PATH=/app/node_modules -w /app $C node -e "
  const D=require('better-sqlite3');const db=new D('/app/data/clasa1.db');
  console.log(db.prepare(\"select username from users where collector=1 limit 1\").get().username);")
echo "   account: $COL -> $(login $COL)"
curl -s -b $J "http://127.0.0.1:$PORT/clasa1/clasa?luna=$L" | sed 's/<[^>]*>/ /g' | tr -s ' \n' ' \n' | grep -E "Masă ·|Afterschool ·|de primit|undefined|NaN" | head -8
C2=$(csrf "clasa?luna=$L")
echo "-- transfer on meals from the collector --"
curl -s -b $J -H 'content-type: application/json' -H "x-csrf-token: $C2" \
  -d "{\"invoiceId\":$FID,\"amount\":$(echo $FACT|cut -d, -f3),\"method\":\"transfer\",\"category\":\"meal\"}" \
  http://127.0.0.1:$PORT/clasa1/api/plata; echo

echo "-- the class report after the transfer --"
curl -s -b $J "http://127.0.0.1:$PORT/clasa1/clasa?luna=$L" | sed 's/<[^>]*>/ /g' | tr -s ' \n' ' \n' | grep -E "primit|rest|de primit|undefined|NaN" | head -6

echo "-- the parent's screen (their child, another account) --"
curl -s -b $J "http://127.0.0.1:$PORT/clasa1/parinte?luna=$L" | sed 's/<[^>]*>/ /g' | tr -s ' \n' ' \n' | grep -E "Afterschool —|Masă —|de dat|de trimis|achitat|undefined|NaN" | head -8

echo "== cleanup =="
docker rm -f $C >/dev/null; rm -rf /tmp/c1verify $J
echo "   done (the verification container and the copy were deleted)"
