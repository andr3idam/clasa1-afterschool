#!/bin/bash
# Verifică, pe IMAGINEA deployată și o COPIE a bazei live, că zilele libere din calendarul
# școlar sunt marcate, netaxate și blocabile/deblocabile. Producția nu e atinsă.
set -e
J=/tmp/c1c.jar
C=c1verify
PORT=8097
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

docker exec -i $C sh -c 'cat > /tmp/pw.js' <<'EOF'
const { openDb } = require('/app/src/db');
const auth = require('/app/src/auth');
(async () => {
  const db = openDb(process.env.DB_PATH);
  const h = await auth.hashParola('verific123x');
  db.prepare("UPDATE utilizatori SET parola_hash = ?, parola_temporara = 0 WHERE nume_utilizator = 'invatatoare'").run(h);
  console.log('parolă de verificare setată');
})();
EOF
docker exec -e NODE_PATH=/app/node_modules -w /app $C node /tmp/pw.js

text() { curl -s -b $J "http://127.0.0.1:$PORT/clasa1/$1" | sed 's/<[^>]*>/ /g' | tr -s ' \n' ' \n'; }

curl -s -c $J -o /dev/null -w "login: %{http_code}\n" -X POST -d "utilizator=invatatoare&parola=$PW" http://127.0.0.1:$PORT/clasa1/login
CSRF=$(curl -s -b $J "http://127.0.0.1:$PORT/clasa1/azi?data=2026-12-24" | sed -n 's/.*data-csrf="\([^"]*\)".*/\1/p' | head -1)

echo "== Luna decembrie (calendar) =="
text "luna?luna=2026-12" | grep -E "Vacanța de iarnă|Zi liberă|vacanță|undefined|NaN" | head -6
echo "== zi de vacanță (24 decembrie) =="
text "azi?data=2026-12-24" | grep -E "Vacanța de iarnă|Am ținut program|liberă|prezenți|undefined|NaN" | head -8
echo "   rânduri de copii afișate (trebuie 0): $(curl -s -b $J "http://127.0.0.1:$PORT/clasa1/azi?data=2026-12-24" | grep -c 'class="rind"')"
echo "== sâmbătă (5 decembrie) =="
text "azi?data=2026-12-05" | grep -E "weekend|Am ținut program|prezenți" | head -4
echo "   rânduri de copii afișate (trebuie 0): $(curl -s -b $J "http://127.0.0.1:$PORT/clasa1/azi?data=2026-12-05" | grep -c 'class="rind"')"
echo "== zi de curs (3 decembrie) =="
echo "   rânduri de copii afișate (trebuie 15): $(curl -s -b $J "http://127.0.0.1:$PORT/clasa1/azi?data=2026-12-03" | grep -c 'class="rind"')"
echo "== încerc să notez prezență în vacanță =="
curl -s -b $J -H 'content-type: application/json' -H "x-csrf-token: $CSRF" \
  -d '{"data":"2026-12-24","copilId":1,"camp":"prezent","valoare":0}' \
  http://127.0.0.1:$PORT/clasa1/api/azi; echo
echo "== deblochez ziua și notez masa =="
curl -s -b $J -H 'content-type: application/json' -H "x-csrf-token: $CSRF" -d '{"data":"2026-12-24","scoala":1}' http://127.0.0.1:$PORT/clasa1/api/zi; echo
curl -s -b $J -H 'content-type: application/json' -H "x-csrf-token: $CSRF" \
  -d '{"data":"2026-12-24","copilId":1,"camp":"comanda","valoare":1}' \
  http://127.0.0.1:$PORT/clasa1/api/azi; echo
echo "== Setări: calendarul anului =="
text "setari" | grep -E "Calendarul școlar|Vacanța|Zi liberă|zile|Cluj" | head -14
echo "== noiembrie (ziua de 30 nov = Sfântul Andrei, notată manual de import) =="
text "azi?data=2026-11-30" | grep -E "Sfântul Andrei|Zi fără program|E zi cu program|Zi liberă" | head -3

echo "== curățenie =="
docker rm -f $C >/dev/null; rm -rf /tmp/c1verify $J
echo "   gata"
