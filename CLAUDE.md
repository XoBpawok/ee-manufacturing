# EVE Echoes Manufacturing Calculator

Розрахунок ресурсів, вартості та часу для побудови предметів у грі **EVE Echoes**.
Перший цільовий предмет — корабель **Naglfar**, але сторінка універсальна: можна вибрати будь-який craftable-предмет.

## Стек

- Vite + React + TypeScript
- Ant Design (UI)
- Дані з echoes.mobi `/data/*.json` наживо, снапшот у CI як запасний варіант
- Ціни — **живі ордери ринку** (ордербук echoes.mobi), не середні ціни

## Джерело даних: echoes.mobi static dataset

Старий API (`/api/v2/*`) **вимкнено 2026-10-28**. Тепер дані беруться зі статичних файлів
`https://echoes.mobi/data/*.json` (список і sha256 — `/data/version.json`; новий REST — `/api/v1`, документація
`https://echoes.mobi/docs`). CORS відкритий (`*`), браузерний `User-Agent` бажаний.

### Завантаження: наживо + снапшот як запасний варіант

`src/api/client.ts` вантажить 5 файлів **наживо** з echoes.mobi (`cache: "no-cache"` — дешева ревалідація, ~700 KB gzip,
~0.4 с). Якщо хоч один не вантажиться — бере **увесь** набір із same-origin снапшота `public/data/`
(ніколи не змішує джерела). `localStorage`-кешу даних немає (7 MB не влазять у квоту); старий ключ
`ec-manufacturing:gamedata:v3` видаляється при завантаженні.

- Снапшот: `scripts/fetch-data.mjs` (Node) качає ті самі 5 файлів і перевіряє обовʼязковий ключ кожного
  (інакше exit 1 — CI падає, а не деплоїть порожнє). CI запускає його перед `npm run build` і по cron кожні 6 год.
- Знімок ордерів для рейтингу: `scripts/fetch-orderbook.mjs` → `public/data/orderbook.json` (див. «Ціни»).
- Локально: `npm run dev` → обидва скрипти з `--if-missing`; `npm run fetch-data` — примусово свіже.
- `public/data/` у `.gitignore`.
- Перетворення сирих файлів у доменні типи — чиста функція `normalizeGameData` (`src/api/normalize.ts`, з тестами).

### Файли

| Файл | Що беремо |
|---|---|
| `blueprints.json` | `blueprints[]`: `blueprint_type_id`, `product_type_id`, `category_id`, `group_id`, `output_num`, `base_money`, `base_time`, `material_amend_att`, `groups[{key, materials[{type_id, icon_id, base_qty}]}]` (1909) |
| `re-recipes.json` | `recipes[]`: `product_type_id`, `relic_type_id`×`relic_num`, `modules`/`components`/`datacores` (`{type_id,num}`), `pass_rate`, `output_num`, `base_money`, `base_time` (1443) |
| `skills.json` | `material_floor` (75), `by_material_attr{attr: {material_base (150), skills[{skill_id, tier, material_reduction_per_level, time_fraction_per_level}]}}` |
| `names.en.json` | `items` (назви предметів **і скілів**), `categories`, `groups`, `species` (назви груп матеріалів: Components, Mineral…) |
| `items.json` | `{id: {icon_id}}` |

Маппінг у `Recipe`: `itemId = product_type_id`, `blueprintId = blueprint_type_id` (для реверсу 0), кількості — **база без
скілів**; `skills` — англійські назви скілів з `by_material_attr[material_amend_att]` (немає атрибута → `[]`, база 150);
тип матеріалу — `species[group.key]`. Реверс: матеріали = реліква (`type "Relic"`) + modules + components + datacores (`"Datacore"`).

### Два джерела рецептів (не перетинаються)

Предмет виробляється (`blueprints.json`) **або** реверсом (`re-recipes.json`), ніколи обома (0 спільних `product_type_id`).
В коді — одна мапа `recipeByItemId` з `kind: 'manufacture' | 'reverse'`.

Реверс має `pass_rate` (напр. 0.4) — ймовірність успіху. Очікувана кількість спроб = `runs / pass_rate`; матеріали,
вартість job і час множаться на `attempts`. Скіли реверсу поки не моделюються (фіксований pass_rate).

### Іконки

`https://echoes.mobi/api/icons/{icon_id}.webp`. `iconByItemId`: спершу `items.json`, далі `icon_id` з рецептів/матеріалів.

### Рекурсивне дерево крафту

Матеріали блюпрінта можуть самі бути craftable (мати власний рецепт за своїм id).
Naglfar → 13 Capital Ship Components → кожен компонент — з мінералів і планетарки. Лист — сирі матеріали без рецепта.
Список craftable-предметів для селектора виводиться з рецептів.

### Ринок (ордербук)

`GET https://echoes.mobi/api/market/orderbook/{type_id}/sellers?page=N` — недокументований, наживо з гри, CORS `*`,
є rate limit (`429` + `Retry-After`; на практиці 5k запитів по 8 паралельно за ~50 с проходять без 429). Ордери
відсортовані за ціною, сторінками по ~10–16, `has_more`. Поля ордера: `price`, `vol_remaining`, `station_id`,
`region_id`, `npc` (NPC-ордери — фіксована ціна, необмежений обсяг), `bid` (0 = продаж). `summary` — **старіший
знімок** (суперечить живим ордерам — ігноруємо). `source:"stored"` + порожні `orders` = ордерів немає.
Ендпоінта buy-ордерів немає (`/buyers` → 404), масового ендпоінта ордерів теж немає (`/api/v1/prices` — лише середні).
Назви станцій — `/data/stations.en.json`.

## Ціни (рішення користувача 2026-12-05)

`prices.json` (середньотижневі ціни угод) **не використовується** — вона бреше для рідкісних предметів (1–2 угоди,
застаріла на дні). Усі ціни — з **живих sell-ордерів** (`src/domain/orderbook.ts`, `src/api/orderbook.ts`).

- **Купівля N шт.** = прохід стаканом від найдешевшого ордера (`quote`/`fillFromOrders`): 2 шт. по 10 + 3 по 20,
  треба 4 → 2×10 + 2×20. Ціна вузла = середня за прохід.
- **Сумарна кількість**: один предмет може купуватися в кількох вузлах дерева — ціна рахується для **сумарної**
  кількості (`computeCalculation` у `tree.ts`: проходи до стабілізації попиту, макс. 8), тож Σ вартостей вузлів =
  один прохід стаканом.
- **Не вистачає на ринку** (ордерів < потрібної сумарної кількості) → предмет «некупівельний» (липко в межах
  розрахунку, щоб проходи збігались): **є рецепт** → крафтиться (`forcedBuild`, перемикач заблоковано, теж для
  блюпрінтів і в авто-режимі); **немає рецепта** → `TreeSummary.feasible = false`, `unpricedItems` (з `available`):
  «неможливо виготовити за рецептом», «Разом» = «неможливо», економія «—». Тег у дереві: «немає на ринку» /
  «на ринку лише N». Часткову купівлю + крафт решти не моделюємо.
- **Глибина**: калькулятор вантажить 1-шу сторінку стакана для кожного предмета піддерева (`subtreeItemIds`,
  `useMarketBooks`: ≤6 запитів паралельно, кеш 5 хв, повтор на 429); якщо її не вистачає й `has_more` —
  догортає сторінки (`needsMore`, до 25 сторінок). Живий запит упав → книга зі знімка, інакше «немає на ринку».
- **Готовий предмет**: ціна продажу = найдешевший sell-ордер (`summary.sellPrice`); «купити готовий» = прохід
  стаканом на `desiredQty` (`buyFinishedCost`).
- **Рейтинг**: знімок `public/data/orderbook.json` (CI, `scripts/fetch-orderbook.mjs`, 1-ша сторінка кожного з
  ~5100 предметів, ~50 с, ~70 KB gzip, exit 1 якщо >5% запитів упало). Сировина купується за стаканом на кількість
  **одного прогону** (не вистачає й немає більше ордерів → предмет випадає; не вистачає, але `has_more` → решта за
  ціною останнього ордера, оцінка). Ціна продажу — найдешевший ордер; немає ордерів → не в рейтингу.

### Ручні ціни (глобальний перемикач)

Перемикач «Ручні ціни» в шапці (`ManualPricesProvider`, `localStorage` `ec-manufacturing:manualPrices:v1`,
за замовчуванням **вимкнено**). Вимкнено — override'и ігноруються, ціни лише для читання. Увімкнено — поля цін
редагуються, override має пріоритет (фіксована ціна, необмежена кількість), ринкова (найдешевший ордер)
показується поряд. Override'и зберігаються **виключно в Supabase** (таблиця `prices`) — спільні для всіх і для
обох сторінок; без налаштованого Supabase оверрайдів немає.

### Попап «живі ордери» (`MarketPopover`)

Іконка 🛒 біля предмета в дереві, у списку покупок і в картці «Ціна на ринку»: топ-3 sell-ордери (ціна, залишок,
продано/виставлено = ознака попиту, станція), для матеріалів — вартість потрібної кількості за стаканом; з
override'ом — різниця з ним.

## Фідбек

Проста форма зворотного зв'язку: плаваюча кнопка (`FloatButton`) на всіх сторінках відкриває
модалку з формою (ім'я — опційно, повідомлення — обовʼязкове) і списком усіх відгуків нижче.
Зберігається в Supabase (таблиця `feedback`: `id`, `name`, `message`, `created_at`) — той самий
бекенд, що й `prices`. Anon може читати весь список і додавати запис (без update/delete з клієнта).
Без налаштованого Supabase кнопка не показується (`feedbackConfigured()` → `null`). Жодної пошти
чи зовнішніх сервісів. SQL — у `supabase/schema.sql`. API — `src/api/feedback.ts`.

### Блюпрінт як вузол дерева (купити або крафтити)

Manufacture-job споживає блюпрінт (один на спробу, напр. `60701000201` = «Naglfar Blueprint»).
У калькуляторі блюпрінт — це **окремий дочірній вузол** дерева (`BuildNode.isBlueprint`), що додається
під кожен manufacture-`build`-вузол із кількістю `attempts`. Як і матеріал, він має перемикач
**крафт / купити** (UI-тег «блюпрінт», золотий):
- **купити** (дефолт): `buyCost = blueprintPrice × attempts`; іде в окремий бакет `totalBlueprintCost`
  (стат-картка «Блюпрінти»), у список матеріалів **не** потрапляє. Блюпрінт, якого не вистачає на ринку, — див. «Ціни».
- **крафт**: рекурсія в рецепт блюпрінта. Багато блюпрінтів самі виробляються **реверсом**
  (`item_reverse_engineering`, `item_id` = id блюпрінта, напр. `60701000201`), тож блюпрінт стає звичайним
  reverse-job; його датакори/debris ідуть у матеріали (`totalBuyCost`), а сам job — у `totalJobCost`.

Авто-оптимізація (`computeOptimalBuildSet`) для manufacture-рецептів сама обирає дешевше — купити чи
крафтити блюпрінт. **Реверс блюпрінтів НЕ споживає** (він їх виробляє), тому для `kind === "reverse"`
блюпрінт-вартість = 0 у `tree.ts`, `optimize.ts` і `rating.ts` (інакше було само-посилання
`blueprintId === itemId`, що хибно нараховувало ринкову ціну блюпрінта на його ж крафт).

`grandTotal = totalBuyCost + totalJobCost + totalBlueprintCost` (бакети неперетинні). Знижка
`capComponentCostReduction` на блюпрінт **не** діє (це окремий buy/job-вузол). Override ціни блюпрінта
працює через ту саму мапу `priceOverrides` за id блюпрінта (лише з «Ручними цінами») (редагується на його рядку
в дереві або в списку покупок). **Рейтинг**: блюпрінт купується (1 на прогін) з ордерів (override → стакан); якщо ордерів немає — за вартістю його крафту (реверс); якщо немає ні ордерів, ні рецепта — предмет випадає з рейтингу.

## Рейтинг: фільтр категорій

Сторінка рейтингу має перемикачі категорій (`recipeCategories(data)` — унікальні `categoryName`
рецептів). `rankCraftProfits` приймає опційний `enabledCategories: Set<string>` і відкидає рецепти інших
категорій **до** сортування й `slice(limit)` — тобто вибравши одну категорію, бачиш її справжній топ-50.
`undefined` = усі категорії (стара поведінка, як у калькуляторі). Стан зберігається в `localStorage` як
набір **вимкнених** категорій під ключем `ec-manufacturing:ratingDisabledCategories:v1` (порожньо = усі
ввімкнені; нові категорії з оновлених даних з'являються ввімкненими).

## Скіли індустрії (формула гри, звірено з echoes.mobi `/api/v1/blueprints/{id}/estimate`)

Кількості, час і вартість job у даних — **база без скілів**.

- **Material amend %** = `max(material_floor 75, material_base 150 − Σ material_reduction(level))` (сума очок скілів рецепта).
  Без скілів 150%, Naglfar на макс. скілах 95%.
- **Кількість на один прогін** = `ceil(base_qty × amend/100)`; job з N прогонів = N × це (**округлення на прогін**,
  як у грі — рішення користувача 2026-12-05). `ceilClean` ігнорує float-шум (100×1.09).
- **Час** = `ceil(base_time × Π(1 + time_fraction(level)))` — множення, не сума. Naglfar на макс: 2 400 000 → 895 796 с.
- Вартість job = `base_money` (жоден рецепт не має money-скілів).
- Ручне поле «Ефективність матеріалів» = amend % гри (75–150), перекриває скіли лише для кількості.
- Передумови тирів (Advanced ≥4 базового, Expert = 5 Advanced) — за англійськими назвами; рівні зберігаються за назвами.
- Знижка `capComponentCostReduction` діє на рецепти з `groupId === 1200050` (Capital Ship Components).

Приклад (Naglfar, `material_reduction` / `time_fraction`):
```
Dreadnought Manufacture           4,8,12,16,20    0,-0.05,-0.1,-0.15,-0.2
Advanced Dreadnought Manufacture  3,6,9,12,15     0,-0.05,-0.1,-0.15,-0.2
Expert Dreadnought Manufacture    1,2,3,4,5       0,-0.05,-0.1,-0.15,-0.2
Capital Ship Manufacture (×3 тири) 1,2,3,4,5      0,0,-0.03,-0.06,-0.1
```

## Поза скоупом (наразі)

Invention, reverse engineering, killmails, планетарка як окремий калькулятор, мультимовність (locale).

## Команди для дослідження API

```bash
UA="Mozilla/5.0 (Windows NT 10.0; Win64; x64)"
curl -s -A "$UA" "https://echoes.mobi/data/version.json"
curl -s -A "$UA" "https://echoes.mobi/api/v1/blueprints/60701000201/estimate?skills=49510000032:5,49510000033:5"
curl -s -A "$UA" "https://echoes.mobi/api/market/orderbook/27011000000/sellers?page=0"
```
