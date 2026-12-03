#!/bin/bash
# Verificare cap-coadă a butonului „Toți absenți" pe IMAGINEA deployată,
# rulată pe app01 peste o COPIE consistentă a bazei live (producția nu e atinsă).
set -e
D=2026-12-01
J=/tmp/c1v.jar
C=c1verify
PORT=8097

rm -rf /tmp/c1verify; mkdir -p /tmp/c1verify/data
# copie consistentă: db.backup() din containerul live (prinde și conținutul din WAL)
docker exec -e NODE_PATH=/app/node_modules -w /app clasa1 node -e "
  const D=require('better-sqlite3');const db=new D('/app/data/clasa1.db');
  db.backup('/tmp/verify-copy.db').then(()=>console.log('copie făcută')).catch(e=>{console.error(e);process.exit(1)});"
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
  const r = db.prepare("UPDATE utilizatori SET parola_hash = ?, parola_temporara = 0 WHERE nume_utilizator = 'invatatoare'").run(h);
  console.log('parola de verificare setată (rânduri: ' + r.changes + ')');
})();
EOF
docker exec -e NODE_PATH=/app/node_modules -w /app $C node /tmp/reset.js

interogare() {
  docker exec -e NODE_PATH=/app/node_modules -w /app $C node -e "
    const D=require('better-sqlite3');const db=new D('/app/data/clasa1.db');
    const r=db.prepare('select count(*) c, coalesce(sum(prezent),0) p from prezenta where data=?').get('$D');
    console.log('   in baza: randuri=' + r.c + ' prezente=' + r.p);"
}
randuri_ecran() {
  curl -s -b $J "http://127.0.0.1:$PORT/clasa1/azi?data=$D" | grep -c 'class="rind"'
}
contor_ecran() {
  curl -s -b $J "http://127.0.0.1:$PORT/clasa1/azi?data=$D" | grep -o 'id="c-prezenti">[0-9]*' | head -1 | grep -o '[0-9]*'
}

echo "== 1. login pe copie =="
STATUS=$(curl -s -c $J -o /dev/null -w '%{http_code}' -X POST -d "utilizator=invatatoare&parola=verific123x" http://127.0.0.1:$PORT/clasa1/login)
echo "   login=$STATUS"
CSRF=$(curl -s -b $J "http://127.0.0.1:$PORT/clasa1/azi?data=$D" | sed -n 's/.*data-csrf="\([^"]*\)".*/\1/p' | head -1)
echo "   csrf lungime=${#CSRF} | copii pe ecran=$(randuri_ecran) | contor=$(contor_ecran)"

echo "== 2. înainte de apăsare =="; interogare

echo "== 3. apăs \"Toți absenți\" =="
STATUS=$(curl -s -b $J -o /dev/null -w '%{http_code}' -X POST -d "_csrf=$CSRF&data=$D&prezent=0" http://127.0.0.1:$PORT/clasa1/azi/bulk)
echo "   POST /azi/bulk prezent=0 -> $STATUS"
interogare
echo "   contor pe ecran dupa: $(contor_ecran)"

echo "== 4. apăs \"Toți prezenți\" =="
STATUS=$(curl -s -b $J -o /dev/null -w '%{http_code}' -X POST -d "_csrf=$CSRF&data=$D&prezent=1" http://127.0.0.1:$PORT/clasa1/azi/bulk)
echo "   POST /azi/bulk prezent=1 -> $STATUS"
interogare
echo "   contor pe ecran dupa: $(contor_ecran)"

echo "== 5. curățenie =="
docker rm -f $C >/dev/null; rm -rf /tmp/c1verify $J
echo "   containerul de verificare și copia bazei au fost șterse"
