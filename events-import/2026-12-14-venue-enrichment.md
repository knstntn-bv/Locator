# Обогащение локаций — 14 декабря 2026

Просмотрен весь реестр из 149 событий, включая прошедшие записи, по прямому запросу пользователя. Выбраны 48 событий с названием площадки или адресом, но без полной пары координат. Новые события не искались, существующие даты и категории не пересматривались.

**Результат: координаты дополнены у 47 событий, добавлены 30 недостающих адресов.** В реестре локаций теперь 81 именованная запись; координаты есть у каждой. Прежние координаты и их происхождение сохранены. Повторно использованы существующие точки Ketch Up, Золберга и КЦ «ЗИЛ», с новыми связями событий. Разные адреса одноимённых площадок не объединялись.

Обновлены [реестр событий](../events-search/events.json), [реестр локаций](../events-search/locations.json) и [сводный актуальный JSON](2026-12-14-current.json). Прежние отдельные выпуски остаются историческими снимками. В сводном файле 78 событий, из них **5 черновиков** вместо 45.

## Что осталось

У «Заповедного сувенира» установлен адрес: Москва, проспект Мира, 119, площадка у павильона №58. [Организатор](https://zapovednysouvenir.ru/) подтверждает открытое пространство возле павильона. Точная точка этой площадки в доступных источниках не найдена; координаты самого здания павильона не подставлены вместо неё. Это единственный не завершённый результат среди выбранных 48.

Четыре остальных черновика актуального файла — «Ладья. Зимняя сказка», «ЗАРЯ», «Маркет у моря» 26–27 декабря и «Шахматный турнир Ход истории» — не имели ни названия площадки, ни адреса и не входили в заданный отбор. По всему реестру таких записей 22, включая прошедшие события; вместе с открытой площадкой у павильона №58 без координат остаются 23 записи.

## Источники и точность

Использованы сайты организаторов и площадок, Яндекс Карты, публичные картографические справочники и Nominatim. Ответы API и выбранные объекты сохранены в locations.json.query_cache и provenance/research соответствующих записей. Запросы Nominatim выполнялись с идентифицирующим User-Agent, последовательно с паузой 1,1 секунды и кэшированием по [правилам использования](https://operations.osmfoundation.org/policies/nominatim/). Атрибуция: © участники OpenStreetMap, ODbL.

Геокодирование не означает проверку проведения мероприятия. Для большинства записей точность соответствует зданию или именованной площадке; точка Флакона относится к комплексу без выбранного наугад зала. Для выставки о Якове Брюсе, занимающей два здания, использована подтверждённая точка Патриаршего дворца — одной из площадок; Успенская звонница также указана в адресе.

Важные уточнения: «Искусство про еду» привязано к галерее на Волхонке, 14, строение 6, а не к главному зданию ГМИИ. «Русские хиты» привязаны к Большому Овчинниковскому переулку, 16 по расписанию Squiz; другой адрес из FindQuiz сохранён в исследовательской пометке. Это самостоятельная площадка и не «Дружба-Сити». Для Волочаевской, 5, корпус 1 использована карта страницы этого здания, уличные центроиды отклонены. Для РУФ180 использован маркер официального сайта.

## Обновлённые события

| № | Ключ события | Событие | Адрес | Широта, долгота | Источники адреса и площадки |
| --- | --- | --- | --- | --- | --- |
| 1 | moscow-2026-016 | TechSup Meetup × YADRO | Москва, Спартаковский переулок, 2, строение 1 | 55.7785705, 37.6724818 | Адрес был в реестре; точный объект подтверждён API, запрос и ответ сохранены в provenance |
| 2 | moscow-2026-076 | Local Ceramics Fest | Москва, Нижняя Сыромятническая улица, 10, строение 7 | 55.7521918, 37.6685578 | [Источник 1](https://localceramics.ru/) |
| 3 | moscow-2026-077 | ArtFlection | Москва, Краснопролетарская улица, 36 | 55.7799145, 37.605748 | [Источник 1](https://artflection.ru/festival26-27-dec); [Источник 2](https://www.amberplazahall.com/en/contacts) |
| 4 | legacy-export-82 | День Игр | Москва, Лужники, 24, строение 24 | 55.7173906, 37.5625513 | [Источник 1](https://gamesday.ru/index.html) |
| 5 | legacy-export-83 | Тогучи | Москва, улица Юрия Никулина, 3 | 55.7905594, 37.5654802 | [Источник 1](https://www.toguchi.ru/) |
| 6 | legacy-export-84 | Уникальные мастера и художники России | Москва, Ильинка, 4 | 55.7537114, 37.6258356 | [Источник 1](https://nhp-dpi.ru/media/press-reliz) |
| 7 | legacy-export-85 | Маркет у моря | Москва, Восточная улица, 4, корпус 1 | 55.7144688, 37.6578813 | [Источник 1](https://marketumorya.ru/12-13dec) |
| 8 | legacy-export-86 | Куклы и мишки Тедди | Москва, Тишинская площадь, 1, строение 1 | 55.7691243, 37.5832469 | [Источник 1](https://www.tishinka.com/contacts.htm) |
| 9 | legacy-export-87 | Маркет 4 Сезона | Москва, Лесная улица, 20, строение 3 | 55.7801899, 37.5929982 | [Источник 1](https://travel.yandex.ru/journal/amp/novogodnie-yarmarki-v-moskve/) |
| 10 | legacy-export-88 | Маркет 4 Сезона | Москва, Большая Новодмитровская улица, 36 | 55.8050165, 37.5855327 | [Источник 1](https://www.flacon.ru/); [Источник 2](https://img.artlebedev.ru/flacon/scheme/flacon-booklet.pdf) |
| 11 | legacy-export-90 | Попкорн маркет | Москва, Новодмитровская улица, 1, строение 17 | 55.8066315, 37.5856906 | [Источник 1](https://probanket.com/74_bojlernaya-hlebozavoda) |
| 12 | legacy-export-91 | Security AI Talks | Москва, 2-я Звенигородская улица, 12, строение 18 | 55.7622416, 37.5558735 | [Источник 1](https://ict2go.ru/events/75027/) |
| 13 | legacy-export-92 | Поговорим про инфру | Москва, Волочаевская улица, 5, корпус 1 | 55.753833, 37.6812 | [Источник 1](https://fortexgroup.ru/bc/volochaevskaya-5-k1/) |
| 14 | legacy-export-93 | Moscow QA #29 | Москва, Отрадная улица, 2Б, строение 1 | 55.857159, 37.599795 | [Источник 1](https://yandex.com/maps/213/moscow/house/otradnaya_ulitsa_2bs1/Z04Ycw5pTkwCQFtvfXR0dn1mbQ==/) |
| 15 | legacy-export-94 | InfraDev Meetup #5: Human Intelligence Powered | Москва, Ленинградский проспект, 39, строение 79 | 55.7969256, 37.5377832 | Адрес был в реестре; точный объект подтверждён API, запрос и ответ сохранены в provenance |
| 16 | legacy-export-95 | Классическая игра #1031.2 | Москва, Покровка, 10, строение 2 | 55.759162, 37.644376 | [Источник 1](https://squiz.ru/schedule) |
| 17 | legacy-export-97 | Классический квиз #1031.3 | Москва, Покровка, 10, строение 2 | 55.759162, 37.644376 | [Источник 1](https://squiz.ru/schedule) |
| 18 | legacy-export-96 | Классический Сквиз #1032.2 | Москва, 1-й Люсиновский переулок, 3Б | 55.7276486, 37.6215513 | [Источник 1](https://squiz.ru/schedule) |
| 19 | legacy-export-98 | Лига новичков #239.1 | Москва, 1-й Люсиновский переулок, 3Б | 55.7276486, 37.6215513 | [Источник 1](https://squiz.ru/schedule) |
| 20 | legacy-export-100 | Тематический | Москва, Мясницкая улица, 13, строение 11 | 55.76276, 37.6332568 | [Источник 1](https://squiz.ru/schedule) |
| 21 | legacy-export-103 | Гарри Поттер. Большой спешл | Москва, Мясницкая улица, 13, строение 11 | 55.76276, 37.6332568 | [Источник 1](https://squiz.ru/schedule) |
| 22 | legacy-export-101 | Русские хиты | Москва, Большой Овчинниковский переулок, 16 | 55.7445679, 37.6301606 | [Источник 1](https://squiz.ru/schedule); [Источник 2](https://findquiz.ru/event/squiz/356279-russkie-hity-6-rok); [Источник 3](https://iwenty.ru/moskva/event/squiz-russkie-hity-6-rok-tefhBLTh) |
| 23 | legacy-export-105 | Русский художник Иван Лубенников | Москва, Кадашёвская набережная, 12 | 55.7429766, 37.6187578 | [Источник 1](https://rusiskusstvo.ru/vystavki/russkiy-khudozhnik-ivan-lubennikov/); [Источник 2](https://new.tretyakov.ru/events/o/ekskursiya-po-vystavke-russkiy-khudozhnik-ivan-lubennikov-dlya-derzhateley-kart-4-urovnya/) |
| 24 | legacy-export-106 | Природа фотографии | Москва, Крымский Вал, 10 | 55.7350619, 37.6066186 | [Источник 1](https://www.tretyakovgallery.ru/exhibitions/o/priroda-fotografii/) |
| 25 | legacy-export-107 | Александр Иванов. Библейские эскизы. Чудеса и проповеди Христа | Москва, Лаврушинский переулок, 10 | 55.7413613, 37.6202196 | [Источник 1](https://kudamoscow.ru/event/vystavka-biblejskie-eskizy-chudesa-i-propovedi-xrista/); [Источник 2](https://www.tretyakovgallery.ru/excursions/o/kuratorskaya-ekskursiya-po-vystavke-uchitel-i-uchenitsa-vasiliy-mate-i-anna-ostroumova-lebedeva/); [Источник 3](https://www.tretyakovgallery.ru/for-visitors/museums/istoricheskoe-zdanie/) |
| 26 | legacy-export-108 | Учитель и ученица. Василий Матэ и Анна Остроумова-Лебедева | Москва, Лаврушинский переулок, 10 | 55.7413613, 37.6202196 | [Источник 1](https://kudamoscow.ru/event/vystavka-biblejskie-eskizy-chudesa-i-propovedi-xrista/); [Источник 2](https://www.tretyakovgallery.ru/excursions/o/kuratorskaya-ekskursiya-po-vystavke-uchitel-i-uchenitsa-vasiliy-mate-i-anna-ostroumova-lebedeva/); [Источник 3](https://www.tretyakovgallery.ru/for-visitors/museums/istoricheskoe-zdanie/) |
| 27 | legacy-export-109 | Павел Третьяков и Василий Поленов | Москва, Лаврушинский переулок, 10 | 55.7413613, 37.6202196 | [Источник 1](https://kudamoscow.ru/event/vystavka-biblejskie-eskizy-chudesa-i-propovedi-xrista/); [Источник 2](https://www.tretyakovgallery.ru/excursions/o/kuratorskaya-ekskursiya-po-vystavke-uchitel-i-uchenitsa-vasiliy-mate-i-anna-ostroumova-lebedeva/); [Источник 3](https://www.tretyakovgallery.ru/for-visitors/museums/istoricheskoe-zdanie/) |
| 28 | legacy-export-110 | Яков Брюс: шотландский гений Петровской эпохи | Москва, Кремль, Соборная площадь, Патриарший дворец и Успенская звонница | 55.751396, 37.617487 | [Источник 1](https://sobory.ru/article/?object=03384); [Источник 2](https://kreml.ru/ru/news/v-muzeiax-moskovskogo-kremlia-otkrylas-vystavka-o-ia) |
| 29 | legacy-export-111 | Иван Билибин. Сказка. Сцена. Судьба | Москва, Пречистенка, 12/2 | 55.7440686, 37.5968988 | [Источник 1](https://pushkinmuseum.ru/vystavki/vystavka-ivan-bilibin-skazka-stsena-sudba-k-150-letiyu-khudozhnika/); [Источник 2](https://pushkinmuseum.ru/vystavki/vystavka-tam-lebedi-zhivut-/); [Источник 3](https://www.pushkinmuseum.ru/vystavki/vystavka-polkovodets-k-190-letiyu-napisaniya-odnoimennogo-stikhotvoreniya-a-s-pushkina/) |
| 30 | legacy-export-112 | Там лебеди живут... | Москва, Пречистенка, 12/2 | 55.7440686, 37.5968988 | [Источник 1](https://pushkinmuseum.ru/vystavki/vystavka-ivan-bilibin-skazka-stsena-sudba-k-150-letiyu-khudozhnika/); [Источник 2](https://pushkinmuseum.ru/vystavki/vystavka-tam-lebedi-zhivut-/); [Источник 3](https://www.pushkinmuseum.ru/vystavki/vystavka-polkovodets-k-190-letiyu-napisaniya-odnoimennogo-stikhotvoreniya-a-s-pushkina/) |
| 31 | legacy-export-113 | Полководец | Москва, Пречистенка, 12/2 | 55.7440686, 37.5968988 | [Источник 1](https://pushkinmuseum.ru/vystavki/vystavka-ivan-bilibin-skazka-stsena-sudba-k-150-letiyu-khudozhnika/); [Источник 2](https://pushkinmuseum.ru/vystavki/vystavka-tam-lebedi-zhivut-/); [Источник 3](https://www.pushkinmuseum.ru/vystavki/vystavka-polkovodets-k-190-letiyu-napisaniya-odnoimennogo-stikhotvoreniya-a-s-pushkina/) |
| 32 | legacy-export-114 | Искусство про еду | Москва, Волхонка, 14, строение 6 | 55.7464881, 37.6053051 | [Источник 1](https://pushkinmuseum.art/events/archive/2026/exhibitions/art_about_food/tickets_and_excursions/index.php); [Источник 2](https://gallery.pushkinmuseum.art/history/history_of_the_building.php) |
| 33 | legacy-export-115 | Гала-концерт IV фестиваля Звезда Рождества | Москва, Варварка, 6, строение 4 | 55.7511289, 37.631287 | [Источник 1](https://zaryadyehall.ru/visitors/purchase-and-refund.php) |
| 34 | legacy-export-121 | Показ фильма-оперы Дж. Пуччини Тоска | Москва, Варварка, 6, строение 4 | 55.7511289, 37.631287 | [Источник 1](https://zaryadyehall.ru/visitors/purchase-and-refund.php) |
| 35 | run-20261214-007 | Аргишти | Москва, Варварка, 6, строение 4 | 55.7511289, 37.631287 | [Источник 1](https://zaryadyehall.ru/visitors/purchase-and-refund.php) |
| 36 | legacy-export-116 | Амадей | Москва, Большая Никитская улица, 23/14/9 | 55.7571214, 37.599605 | [Источник 1](https://teatrunikitskihvorot.ru/welcome/) |
| 37 | legacy-export-117 | Мёртвые души | Москва, улица Руставели, 19 | 55.8140495, 37.6001366 | [Источник 1](https://www.spesivcev.ru/kontaktyi.html) |
| 38 | legacy-export-118 | Гадкий утёнок | Москва, улица Барклая, 9 | 55.7411807, 37.4997891 | [Источник 1](https://www.culture.ru/institutes/10892/folklornyi-centr-moskva) |
| 39 | legacy-export-119 | Сделка | Москва, Тверской бульвар, 23 | 55.7623897, 37.6014785 | [Источник 1](https://pteatr.com/repertuar/sdelka/) |
| 40 | legacy-export-120 | Игра по правилам и без | Москва, улица Гарибальди, 23, корпус 4 | 55.6727109, 37.5550796 | [Источник 1](https://mdtbenefis.ru/contacts/) |
| 41 | legacy-export-122 | Roblox | Москва, Хамовнический Вал, 12 | 55.7177643, 37.5742068 | Адрес был в реестре; точный объект подтверждён API, запрос и ответ сохранены в provenance |
| 42 | legacy-export-123 | Игра Cashflow: тренировка финансового мышления | Москва, Старомонетный переулок, 22, строение 3 | 55.7392215, 37.6184867 | [Источник 1](https://art-feniks.clients.site/); [Источник 2](https://t.me/s/galleryartphoenix) |
| 43 | legacy-export-125 | Мафия и нежные чувства | Москва, Преображенская площадь, 12 | 55.7942819, 37.7138693 | [Источник 1](https://afisha.yandex.ru/moscow/other/places/oots-im-mossoveta) |
| 44 | run-20261214-002 | Новогодний маркет «Встреча» | Москва, Зеленоград, улица Панфилова, 11 | 55.982083568752614, 37.17446049999997 | [Источник 1](https://stationfood.ru/); [Источник 2](https://yandex.com/profile/47699069548/) |
| 45 | run-20261214-006 | Найс дайс | Москва, Профсоюзная улица, 115, корпус 1 | 55.6307563, 37.5192104 | [Источник 1](https://kulturauzao.ru/biblio190) |
| 46 | run-20261214-008 | Египетская марка | Москва, Кутузовский проспект, 30 | 55.7428513, 37.5351076 | [Источник 1](https://fomenki.ru/performance/egypt_stamp/) |
| 47 | run-20261214-010 | Кинопоказ «Клаус» | Москва, Новослободская улица, 48 | 55.78626, 37.59566 | [Источник 1](https://roof180.ru/place) |

## Проверки

Штатный parseEvents с allowDrafts=true принял все 78 записей. missingEventFields показал 5 оставшихся черновиков. Перед сохранением проверены неизменность прочих полей события, защита ранее заполненных координат и сохранность происхождения существующих точек. Для каждого обогащённого события сохранены источники, выбранный объект, изменения и связь с локацией. Временная папка удаляется только после этих проверок и сохранения отчёта. БД не изменялась.
