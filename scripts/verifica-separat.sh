#!/bin/bash
# Verifică pe IMAGINEA deployată, peste o COPIE a bazei live, că sumele sunt separate
# (învățătoare / masă) și că plățile se duc pe buzunarul corect. Producția nu e atinsă.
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

# în COPIE: parolă cunoscută pentru învățătoare și pentru un părinte făcut colector
docker exec -i $C sh -c 'cat > /tmp/pregatire.js' <<'EOF'
const { openDb } = require('/app/src/db');
const auth = require('/app/src/auth');
(async () => {
  const db = openDb(process.env.DB_PATH);
  const h = await auth.hashParola('verific123x');
  db.prepare("UPDATE utilizatori SET parola_hash = ?, parola_temporara = 0 WHERE nume_utilizator = 'invatatoare'").run(h);
  const p = db.prepare("SELECT * FROM utilizatori WHERE rol = 'parinte' LIMIT 1").get();
  if (p) {
    db.prepare('UPDATE utilizatori SET parola_hash = ?, parola_temporara = 0, colector = 1 WHERE id = ?').run(h, p.id);
    console.log('colector de test: ' + p.nume_utilizator);
  } else {
    console.log('ATENȚIE: nu există cont de părinte în copie');
  }
  // o masă comandată, ca să existe și sumă pe buzunarul de masă
  const copil = db.prepare('SELECT id FROM copii ORDER BY id LIMIT 1').get();
  db.prepare("UPDATE prezenta SET comanda = 1 WHERE copil_id = ? AND data = (SELECT MAX(data) FROM prezenta WHERE copil_id = ?)").run(copil.id, copil.id);
  console.log('masă marcată pentru copilul ' + copil.id);
})();
EOF
docker exec -e NODE_PATH=/app/node_modules -w /app $C node /tmp/pregatire.js

login() { curl -s -c $J -o /dev/null -w '%{http_code}' -X POST -d "utilizator=$1&parola=$PW" http://127.0.0.1:$PORT/clasa1/login; }
csrf() { curl -s -b $J "http://127.0.0.1:$PORT/clasa1/$1" | sed -n 's/.*data-csrf="\([^"]*\)".*/\1/p' | head -1; }

echo "== login învățătoare: $(login invatatoare) =="
C1=$(csrf "facturi?luna=$L")
echo "-- Facturi pe copie (luna $L) --"
curl -s -b $J "http://127.0.0.1:$PORT/clasa1/facturi?luna=$L" | sed 's/<[^>]*>/ /g' | tr -s ' \n' ' \n' | grep -E "Învățătoare|Masă|Total lună|lei|undefined|NaN" | head -12

echo "-- Închid luna în copie --"
curl -s -b $J -H 'content-type: application/json' -H "x-csrf-token: $C1" -d "{\"luna\":\"$L\"}" http://127.0.0.1:$PORT/clasa1/api/inchide-luna | head -c 200; echo

echo "-- Plăți: cash pe afterschool pentru primul copil --"
FACT=$(docker exec -e NODE_PATH=/app/node_modules -w /app $C node -e "
  const D=require('better-sqlite3');const db=new D('/app/data/clasa1.db');
  const f=db.prepare(\"select f.*, c.nume from facturi f join copii c on c.id=f.copil_id where f.luna=? order by c.nume limit 1\").get('$L');
  console.log(f.id+','+f.total_afterschool+','+f.total_mancare);")
FID=$(echo $FACT | cut -d, -f1)
echo "   factura $FID (afterschool $(echo $FACT|cut -d, -f2), masă $(echo $FACT|cut -d, -f3))"
curl -s -b $J -H 'content-type: application/json' -H "x-csrf-token: $C1" \
  -d "{\"facturaId\":$FID,\"suma\":50,\"metoda\":\"cash\",\"categorie\":\"invatatoare\"}" \
  http://127.0.0.1:$PORT/clasa1/api/plata; echo

echo "-- Plăți: încerc să trec masa peste restul ei --"
curl -s -b $J -H 'content-type: application/json' -H "x-csrf-token: $C1" \
  -d "{\"facturaId\":$FID,\"suma\":9999,\"metoda\":\"cash\",\"categorie\":\"masa\"}" \
  http://127.0.0.1:$PORT/clasa1/api/plata; echo

echo "-- Ecranul Plăți al învățătoarei --"
curl -s -b $J "http://127.0.0.1:$PORT/clasa1/plati?luna=$L" | sed 's/<[^>]*>/ /g' | tr -s ' \n' ' \n' | grep -E "Afterschool ·|Masă ·|de încasat|undefined|NaN" | head -10

echo "-- Raport printabil --"
curl -s -b $J "http://127.0.0.1:$PORT/clasa1/facturi/print?luna=$L" | sed 's/<[^>]*>/ /g' | tr -s ' \n' ' \n' | grep -E "Total de dat|Total de plătit|Total general|undefined|NaN" | head -5

echo "== login părinte colector =="
rm -f $J
COL=$(docker exec -e NODE_PATH=/app/node_modules -w /app $C node -e "
  const D=require('better-sqlite3');const db=new D('/app/data/clasa1.db');
  console.log(db.prepare(\"select nume_utilizator from utilizatori where colector=1 limit 1\").get().nume_utilizator);")
echo "   cont: $COL -> $(login $COL)"
curl -s -b $J "http://127.0.0.1:$PORT/clasa1/clasa?luna=$L" | sed 's/<[^>]*>/ /g' | tr -s ' \n' ' \n' | grep -E "Masă ·|Afterschool ·|de primit|undefined|NaN" | head -8
C2=$(csrf "clasa?luna=$L")
echo "-- transfer pe masă de la colector --"
curl -s -b $J -H 'content-type: application/json' -H "x-csrf-token: $C2" \
  -d "{\"facturaId\":$FID,\"suma\":$(echo $FACT|cut -d, -f3),\"metoda\":\"transfer\",\"categorie\":\"masa\"}" \
  http://127.0.0.1:$PORT/clasa1/api/plata; echo

echo "-- raportul clasei după transfer --"
curl -s -b $J "http://127.0.0.1:$PORT/clasa1/clasa?luna=$L" | sed 's/<[^>]*>/ /g' | tr -s ' \n' ' \n' | grep -E "primit|rest|de primit|undefined|NaN" | head -6

echo "-- ecranul părintelui (copilul lui, alt cont) --"
curl -s -b $J "http://127.0.0.1:$PORT/clasa1/parinte?luna=$L" | sed 's/<[^>]*>/ /g' | tr -s ' \n' ' \n' | grep -E "Afterschool —|Masă —|de dat|de trimis|achitat|undefined|NaN" | head -8

echo "== curățenie =="
docker rm -f $C >/dev/null; rm -rf /tmp/c1verify $J
echo "   gata (containerul de verificare și copia au fost șterse)"
