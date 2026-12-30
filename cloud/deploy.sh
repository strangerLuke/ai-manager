#!/usr/bin/env bash
# Разворачивает помощника в Yandex Cloud. Повторный запуск обновляет код и настройки.
# Нужны Node.js 20+, утилита yc (после yc init) и заполненный .env. Адрес вебхука попадает в Lockbox, а не в настройки функции.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] || { echo "Нет файла .env. Скопируйте .env.example и заполните."; exit 1; }
get() { sed -n "s/^$1=//p" .env | tail -n 1 | tr -d '\r'; }
field() { node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{const v=process.argv[1].split(".").reduce((o,k)=>o?.[k],JSON.parse(s||"{}"));console.log(v??"")})' "$1"; }
hook="$(get BITRIX_WEBHOOK_URL)"; [ -n "$hook" ] || { echo "В .env не задан BITRIX_WEBHOOK_URL."; exit 1; }
folder="$(yc config get folder-id)"; [ -n "$folder" ] || { echo "Сначала выполните yc init."; exit 1; }
name=ai-pomoshchnik

echo "1/5 Сервисный аккаунт"
yc iam service-account get "$name" >/dev/null 2>&1 || yc iam service-account create --name "$name" >/dev/null
sa="$(yc iam service-account get "$name" --format json | field id)"
for role in ai.languageModels.user functions.functionInvoker; do
  yc resource-manager folder add-access-binding "$folder" --role "$role" --subject "serviceAccount:$sa" >/dev/null
done

echo "2/5 Секрет с адресом вебхука"
payload="$(HOOK="$hook" node -e 'console.log(JSON.stringify([{key:"webhook",text_value:process.env.HOOK}]))')"
if yc lockbox secret get "$name" >/dev/null 2>&1; then yc lockbox secret add-version "$name" --payload "$payload" >/dev/null
else yc lockbox secret create --name "$name" --payload "$payload" >/dev/null; fi
secret="$(yc lockbox secret get "$name" --format json | field id)"
version="$(yc lockbox secret get "$name" --format json | field current_version.id)"
yc lockbox secret add-access-binding "$name" --role lockbox.payloadViewer --subject "serviceAccount:$sa" >/dev/null

echo "3/5 Функция"
yc serverless function get "$name" >/dev/null 2>&1 || yc serverless function create --name "$name" >/dev/null
fn="$(yc serverless function get "$name" --format json | field id)"
src="$(node cloud/build.js)"
env_args=(--environment "YANDEX_FOLDER_ID=$folder")
for key in YANDEX_MODEL BITRIX_SEND BITRIX_OPERATOR_ID BITRIX_IBLOCK_ID BITRIX_CATEGORY_ID BITRIX_PRICE_GROUP BITRIX_AUTO_HOURS BITRIX_NEW_STAGE; do
  value="$(get "$key")"; [ -z "$value" ] || env_args+=(--environment "$key=$value")
done
yc serverless function version create --function-id "$fn" --runtime nodejs22 --entrypoint index.handler --memory 128MB --execution-timeout 58s \
  --source-path "$src" --service-account-id "$sa" "${env_args[@]}" \
  --secret "environment-variable=BITRIX_WEBHOOK_URL,id=$secret,version-id=$version,key=webhook" >/dev/null

echo "4/5 Один экземпляр функции на зону"
yc serverless function set-scaling-policy --id "$fn" --tag '$latest' --zone-instances-limit 1 --zone-requests-limit 1 >/dev/null

echo "5/5 Таймер: каждую минуту"
yc serverless trigger get "$name" >/dev/null 2>&1 || yc serverless trigger create timer --name "$name" --cron-expression '* * * * ? *' \
  --invoke-function-id "$fn" --invoke-function-service-account-id "$sa" >/dev/null
[ "$(get BITRIX_SEND)" = on ] && echo "Готово. Помощник пишет клиентам сам." || echo "Готово. Отправка клиентам выключена: BITRIX_SEND=on в .env включит её после повторного запуска."
echo "Остановить: приостановите триггер $name в консоли Yandex Cloud (Cloud Functions, Триггеры)."
