#!/bin/bash
# End-to-end check of the "Toți absenți" button on the DEPLOYED IMAGE,
# run on app01 over a consistent COPY of the live database (production is not touched).
set -e
D=2026-12-01
J=/tmp/c1v.jar
C=c1verify
PORT=8097

rm -rf /tmp/c1verify; mkdir -p /tmp/c1verify/data
# consistent copy: db.backup() from the live container (also captures the WAL content)
docker exec -e NODE_PATH=/app/node_modules -w /app clasa1 node -e "
  const D=require('better-sqlite3');const db=new D('/app/data/clasa1.db');
  db.backup('/tmp/verify-copy.db').then(()=>console.log('copy made')).catch(e=>{console.error(e);process.exit(1)});"
docker cp clasa1:/tmp/verify-copy.db /tmp/c1verify/data/clasa1.db
docker exec clasa1 rm -f /tmp/verify-copy.db
sudo chown -R 1000:1000 /tmp/c1verify

docker rm -f $C >/dev/null 2>&1 || true
docker run -d --name $C -p 127.0.0.1:$PORT:8099 \
  -e BASE_PATH=/clasa1 -e DB_PATH=/app/data/clasa1.db -e CONFIG_PATH=/app/config/config.json \
  -e SESSION_SECRET=verificare -e TZ=Europe/Bucharest \
  -v /tmp/c1verify/data:/app/data -v /opt/clasa1/config:/app/config:ro clasa1:1 >/dev/null
sleep 3

docker exec -i $C sh -c 'cat > /tmp/reset.js' <<'EOF'
const { openDb } = require('/app/src/db');
const auth = require('/app/src/auth');
(async () => {
  const db = openDb(process.env.DB_PATH);
  const h = await auth.hashParola('verific123x');
  const r = db.prepare("UPDATE users SET password_hash = ?, temporary_password = 0 WHERE username = 'invatatoare'").run(h);
  console.log('verification password set (rows: ' + r.changes + ')');
})();
EOF
docker exec -e NODE_PATH=/app/node_modules -w /app $C node /tmp/reset.js

interogare() {
  docker exec -e NODE_PATH=/app/node_modules -w /app $C node -e "
    const D=require('better-sqlite3');const db=new D('/app/data/clasa1.db');
    const r=db.prepare('select count(*) c, coalesce(sum(present),0) p from attendance where date=?').get('$D');
    console.log('   in db: rows=' + r.c + ' present=' + r.p);"
}
randuri_ecran() {
  curl -s -b $J "http://127.0.0.1:$PORT/clasa1/azi?data=$D" | grep -c 'class="rind"'
}
contor_ecran() {
  curl -s -b $J "http://127.0.0.1:$PORT/clasa1/azi?data=$D" | grep -o 'id="c-prezenti">[0-9]*' | head -1 | grep -o '[0-9]*'
}

echo "== 1. login on the copy =="
STATUS=$(curl -s -c $J -o /dev/null -w '%{http_code}' -X POST -d "username=invatatoare&password=verific123x" http://127.0.0.1:$PORT/clasa1/login)
echo "   login=$STATUS"
CSRF=$(curl -s -b $J "http://127.0.0.1:$PORT/clasa1/azi?data=$D" | sed -n 's/.*data-csrf="\([^"]*\)".*/\1/p' | head -1)
echo "   csrf length=${#CSRF} | children on screen=$(randuri_ecran) | counter=$(contor_ecran)"

echo "== 2. before pressing =="; interogare

echo "== 3. press \"Toți absenți\" =="
STATUS=$(curl -s -b $J -o /dev/null -w '%{http_code}' -X POST -d "_csrf=$CSRF&date=$D&present=0" http://127.0.0.1:$PORT/clasa1/azi/bulk)
echo "   POST /azi/bulk present=0 -> $STATUS"
interogare
echo "   counter on screen after: $(contor_ecran)"

echo "== 4. press \"Toți prezenți\" =="
STATUS=$(curl -s -b $J -o /dev/null -w '%{http_code}' -X POST -d "_csrf=$CSRF&date=$D&present=1" http://127.0.0.1:$PORT/clasa1/azi/bulk)
echo "   POST /azi/bulk present=1 -> $STATUS"
interogare
echo "   counter on screen after: $(contor_ecran)"

echo "== 5. cleanup =="
docker rm -f $C >/dev/null; rm -rf /tmp/c1verify $J
echo "   the verification container and the database copy were deleted"
