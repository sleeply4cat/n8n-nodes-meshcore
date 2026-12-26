# MeshCore в n8n — карта покрытия и план проверок

Проверена рабочая сборка 0.10.0 с @liamcottle/meshcore.js 1.15.1 и локальным расширением. База сравнения — 0.9.0 из Git (6761bd0, библиотека 1.13.0 из lock-файла) и исходный архив 0.10.0 до исправлений.

## Что покрыто

| Уровень | Покрытие | Как проверяли |
|---|---|---|
| MeshCore | 84 операции через ConnectionManager | Вызов execute с параметрами редактора, проверка items и ответа реальных обработчиков прошивки на Linux |
| Utilities | 14 операций без TCP | Все 13 видов кодирования, обратный разбор и сравнение хеша. Получение credentials в этом тесте считается ошибкой |
| MeshCore Trigger | 20 событий из 17 push-кодов | 19 событий с виртуальных узлов. Для loginFail подан кадр 0x86 в парсер, так как неверный пароль может остаться без ответа |
| Companion 1.19.0 | 58 из 59 команд имеют путь через ноду | Нет CMD_IMPORT_PRIVATE_KEY (24). Учитывается покрытие кода команды, а не каждой комбинации байтов |
| Удалённые узлы | Repeater и Sensor | Статус, ACL, соседи, владелец, CLI, подписки и история датчика. Keep-alive проверяется через hasConnection, отдельной операции отправки keep-alive нет |
| n8n 2.50.20 и 3.7.6 | По два интеграционных сценария на версию | Управляемая подписка на виртуальной прошивке и workflow через локальный mux со вторым клиентом. Полный перечень операций и событий проверяется на хосте и в обоих контейнерах с установленным пакетом |

| Companion и Repeater | Протокол | Успешных операций с Utilities | Событий с кадром loginFail | Ожидаемые ограничения |
|---|---|---|---|---|
| 1.16.0 | 13 | 95 | 19 | Нет локального CLI, подписки и отписки, нет telemetryPush |
| 1.17.1 | 13 | 95 | 19 | Те же ограничения |
| 1.18.0 | 14 | 96 | 19 | Нет подписки и отписки у этого Repeater, нет telemetryPush от него |
| 1.19.0 | 14 | 98 | 20 | Все перечисленные сценарии |

Для getAvgMinMax во всех строках использован Sensor 1.19.0 с контрольным рядом данных. В отдельной матрице 4×4 проверены смешанные версии. Companion 1.18.0 принимает telemetryPush от Repeater 1.19.0. Для 1.16.0 и 1.17.1 запрос подписки может пройти, но push до приложения не дойдёт. Протокол 14 сам по себе не гарантирует подписки на удалённом узле.

## Итоги приёмки 0.10.0

Пройдены 165 unit-тестов и 292 проверки на 16 парах версий Companion и Repeater. [Сценарии приёмки](ACCEPTANCE.ru.md) содержат критерии для 98 операций и 20 событий. [Стенд](test/headless/README.md) проверяет соответствие сценариев каталогу.

На физическом Companion 1.16.0 через общий TCP-мультиплексор проверены чтение времени из workflow обеих версий n8n, получение информации об устройстве, адресной книги и статистики. Прямые запросы к репитеру подтвердили права администратора и получение статуса. Настройки, очередь сообщений и публичные каналы в этой проверке не затрагивались.

## Покрытие полей

В 98 действиях редактор показывает 270 сочетаний операции и входного поля. Вызовы execute на стенде прочитали все 270 со значением, отличным от стандартного. В подсчёт входят и ожидаемые отказы на старых прошивках. Повторяющиеся поля считаются отдельно по операциям. Селекторы, credentials, настройки триггера и дочерние элементы коллекций ключей не включены.

Для 1.19.0 проверяется присутствие и тип 647 полей, включая вложенные поля результатов и событий. Для 1.18.0 таких полей 635, для 1.16.0 и 1.17.1 — 634. Список собран по успешным сценариям и зафиксирован в output-contract.json. Это проверка структуры совокупности ответов. Значения проверяются отдельно, например через запись и обратное чтение маршрута, передачу и получение текста, сравнение тегов, хешей и контрольных показаний. Перебор всех сочетаний параметров и независимая проверка каждого числового показания в эти числа не входят.

## Новые режимы и совместимость

| Задача | Настройка | Что учитывать при обновлении |
|---|---|---|
| Синхронизировать контакты | contact.getAll с incremental=true, на первом запуске since=0 | Возвращает один item с contacts и mostRecentLastmod даже для пустой страницы. Сохраните метку после обработки страницы. Выборка использует lastMod > since. Удаления и несколько изменений в одну секунду требуют периодической полной сверки. По умолчанию сохраняется один item на контакт |
| Записать путь | routeHashSize=1, 2 или 3 для contact.addOrUpdate, contact.setPath и channel.sendData с direct | По умолчанию один байт на переход. Длина пути кратна ширине хеша, максимум 64 байта и 63 перехода. Исправлено чтение трёхбайтовых путей |
| Явная команда CLI | message.sendDirect или sendDirectAwaitReply с txtType=3 | Нужен протокол 14+. Для 13 остаётся CLI Data (1). Оба типа без ACK, поэтому reliableDelivery нужно отключить. Для ожидания результата используйте sendDirectAwaitReply |
| Подписанное сообщение комнаты | На приёме txtType=2, senderPrefix — четыре байта автора в hex | Старые сборки добавляли байты автора к text. Уберите ручное обрезание строки в workflow. publicKeyPrefix обозначает отправивший узел. Для создания такого кадра используйте utilities.encodeDirectMessage с directTxtType=2 и senderPrefix. Companion отклоняет отправку типа 2 через sendDirect |
| Офлайн-пакеты | Для 12 кодировщиков доступны routeType, encodePath, encodePathHashSize и оба кода транспорта для типов 0 и 3 | У encodeTrace свой маршрут в полезной нагрузке. В декодированном личном сообщении сохранён прежний упакованный txtType, добавлены textType и attempt. У CLI expectedAck теперь null. В Signed Plain ожидаемый ACK учитывает ключ получателя |
| Снять трассу | diagnostics.tracePath с traceTag и traceAuth | При теге 0 выбирается случайное значение. Трасса допускает 1, 2, 4, 8 байт на переход. Для ожидаемого push доступны все 17 кодов через awaitEvent. Message Waiting сообщает о наличии данных, но сам очередь не читает |
| Прочитать историю Sensor | repeater.getAvgMinMax с decodeHistory=true | Сохраняется responseData, добавляются timestamp и readings с channel, type, min, max, avg. Нераспознанный хвост возвращается в unparsedHex |
| Разобрать двоичный ответ | diagnostics.sendBinaryRequest с decodeResponse=true | В decoded попадают статус (01), телеметрия (03), история (04), ACL (05), соседи (06), владелец (07). Коды указаны в hex. Для неизвестных типов decoded=null, при ошибке разбора доступен decodeError. Исходный responseData сохраняется. У getNeighbours extraTimeoutMs применяется и внутри запроса |

## Как читать таблицы

Выберите ресурс и значение operation. CMD — основные десятичные коды протокола Companion. Вспомогательные чтения, например запрос секрета канала, могут добавлять команды. Push указан в hex. «Все» означает четыре проверенные версии. Звёздочка у поля означает required в редакторе. После знака равенства приведено исходное значение редактора, включая пустые строки, которые нужно заполнить. Используются credentials meshCoreTcpApi с host и port (по умолчанию 5000).

Ответы показывают поля верхнего уровня из успешных прогонов и отдельных веток тайм-аута. Скобки [ ] означают серию выходных items. Пустая выборка даёт ноль items. Поля ключей и двоичных данных передаются в hex, время — в Unix-секундах, тайм-ауты — в мс. telemetry содержит записи channel, type, value. Форма parsed и data зависит от типа пакета или статистики. У decode несовпадение фильтра payloadTypes даёт ноль items. При отсутствии контакта или канала поиск может вернуть found=false. Ошибка операции останавливает узел либо поступает в ветку обработки ошибок n8n.

## Типовые workflow

1. **Контроль доступности.** Schedule Trigger → device.getDeviceTime → сравнение с часами хоста. Не вычитывает сообщения и не передаёт пакеты в эфир.
2. **Доставка.** contact.getByKey → message.sendDirect с reliableDelivery=true → проверка delivered, phase и attempts. При потере первой передачи проверен сброс маршрута и повтор через flood. Отдельный awaitDelivery видит только новые подтверждения. Для ответа собеседника используйте sendDirectAwaitReply.
3. **Канал.** channel.findByName → проверка точного имени HOME → передача возвращённого channelIdx в message.sendChannel. Эхо подтверждает ретрансляцию, получение каждым участником неизвестно. Секрет из ответа канала не сохраняйте в журнал.
4. **Мониторинг.** repeater.login → getAccessLevel → getStatus. При отключённом keep-alive возможны одновременно connected=false и role=admin. Для истории используйте getAvgMinMax с ключом Sensor. В responseData первые четыре байта задают время, далее идут канал, тип LPP и min, max, avg.
5. **События.** MeshCore Trigger с telemetryPush и manageSubscription=true → проверка порога → запись метрики. Для разных репитеров нужны разные pushTag. В бинарном push нет ключа отправителя.
6. **Приём сообщений.** Один trigger может слушать directMessage, channelMessage и channelData. Он вычитывает общую очередь. Независимый опрос getWaiting или syncNext может забрать сообщения раньше триггера.
7. **Диагностика.** logRxData.raw → utilities.decode → фильтр по payloadType. Утилиты только строят и разбирают пакеты. Отправка требует отдельного действия.

## Совместимость и исправления

| Сценарий | Что показало сравнение | Влияние |
|---|---|---|
| sign → запись → чтение | В 0.9.0 и первой 0.10.0 обработчик OK после подписи повторял SIGN_FINISH. Следующая операция могла получить ошибку bad state | Обработчики снимаются после каждого шага. Формат signature сохранён |
| addOrUpdate и setPath | Обе старые сборки смещали поля при коротком пути, setPath мог зависнуть уже после записи. Пустой путь отклонялся | Слот пути дополнен до 64 байтов, обновление ждёт OK. Пустой setPath теперь выполняет обещанную запись direct с нулём переходов. Для flood нужен resetPath. Проверьте выражения, которые иногда возвращают пустую строку |
| Некорректные ключи и пути | Раньше библиотека могла отправить неполный ключ или некорректную длину | Для записи контакта нужны 32 байта ключа и максимум 63 перехода и 64 байта. Невалидный ввод отклоняется до записи |
| getBatteryVoltage | Исходная библиотека читала только напряжение | По умолчанию JSON прежний. При includeStorage=true добавляются storageUsedKb и storageTotalKb в КиБ, если эти поля есть в кадре |
| sendBinaryRequest и getAvgMinMax | Общий тайм-аут мог прервать долгий запрос. Sensor читает два резервных байта после интервала | Учтён extraTimeoutMs, добавлены явные нулевые байты. Ответ остаётся в responseData |
| Вход и события | В 0.9.0 login возвращал только префикс и reserved, кадр отказа пропускался | Существующие поля сохранены. В 0.10.0 добавлены сведения о роли, два события и шесть действий. При откате на 0.9.0 они недоступны |

Идентификаторы нод, ресурсов, операций и credentials сохранены. Для подписанных сообщений, CLI с ACK и строгих схем JSON см. раздел о новых режимах. При строгой проверке полного JSON учитывайте расширенный результат login относительно 0.9.0. Ранее повреждённые записи контактов автоматически не переписываются. Для проверки используйте getByKey и доверенный источник исходной карточки.

## План проверок

1. **Выполнено.** Сверить селекторы, параметры и обработчики с CMD и PUSH из companion_radio/MyMesh.cpp, проверить отдельные запросы по simple_repeater/MyMesh.cpp и simple_sensor/SensorMesh.cpp.
2. **Выполнено.** Проверить каждую операцию и событие, потерю пакета, ACK, direct → flood, переполнение адресной книги, снятие и истечение подписки. Исправить выявленные ошибки и повторить прогоны.
3. **Выполнено.** Сравнить старые сборки, прогнать линтер, unit-тесты, матрицу версий и оба n8n. Повторять перед выпуском. Из test/headless запустить ./check.sh. Дополнительная проверка mux требует MESHCORE_TEST_MUX=1 и исходников моста.
4. **Дальнейшее покрытие.** Для отдельного Room Server проверить специфичные сценарии комнаты. Для физического стенда отдельно оценить задержки, реальные перезагрузки и сохранность настроек после отключения питания. Решение о добавлении импорта приватного ключа требует отдельной оценки риска замены идентичности.

Стенд использует изолированные процессы, локальный TCP и память вместо флеш-накопителя. Тесты reboot и factoryReset проверяют команду, вызов перезагрузки и защиту сброса. Они не проверяют загрузку физической платы. Экспорт ключа разрешён только в тестовой сборке компаньона и может быть отключён в реальном устройстве. Публичных передач и обращений к рабочим компаньонам в этом прогоне не было.

## device

| Операция | CMD | Сценарий | Вход и значения по умолчанию | Поля ответа | Версии |
|---|---|---|---|---|---|
| `exportPrivateKey` | 23 | Получить пару ключей для локального декодера. Нужны confirmExport и разрешение прошивки | `confirmExport=false` | `advName, privateKey, publicKey` | все |
| `factoryReset` | 51 | Сбросить стенд после теста с явным confirm | `confirm=false` | `success` | все |
| `getAllowedRepeatFreq` | 60 | Проверить диапазоны для клиентской ретрансляции | — | `ranges` | все |
| `getAutoAddConfig` | 59 | Прочитать маску автоматического добавления и предел переходов | — | `config, maxHops` | все |
| `getBatteryVoltage` | 20 | Настроить предупреждение о разряде по мВ | `includeStorage=false` | `batteryMilliVolts`<br>или `batteryMilliVolts, storageTotalKb, storageUsedKb` | все |
| `getCustomVars` | 40 | Найти имена доступных настроек датчика | — | `raw, vars` | все |
| `getDeviceInfo` | 22 | Выбрать ветку workflow по версии протокола и длине хеша | — | `blePin, clientRepeat, firmwareBuildDate, firmwareVer, firmwareVersion, manufacturerName, maxChannels, maxContacts, pathHashMode, pathHashSize` | все |
| `getDeviceTime` | 5 | Проверить доступность компаньона без радиообмена | — | `epochSecs` | все |
| `getRadioParams` | 1 | Сохранить частоту, полосу, SF, CR и мощность перед настройкой | — | `bandwidthKhz, codingRate, frequencyMhz, maxTxPowerDbm, spreadingFactor, txPowerDbm` | все |
| `getSelfInfo` | 1 | Узнать свой ключ, имя и политику телеметрии | — | `advLat, advLon, advertLocPolicy, manualAddContacts, maxTxPower, multiAcks, name, publicKey, radioBw, radioCr, radioFreq, radioSf, telemetryModeBase, telemetryModeEnv, telemetryModeLoc, txPower, type` | все |
| `getSelfTelemetry` | 39 | Прочитать локальные показания Cayenne LPP | — | `lppSensorData, publicKeyPrefix, telemetry` | все |
| `getStats` | 56 | Опросить ядро (0), радио (1) и счётчики пакетов (2) | `statsType=0` | `data, raw, type` | все |
| `getTuningParams` | 43 | Проверить задержку RX и коэффициент эфирного времени | — | `airtimeFactor, rxDelayBase` | все |
| `reboot` | 19 | Запросить перезапуск. Успех означает отсутствие немедленного отказа | — | `success` | все |
| `runCliCommand` | 66 | Выполнить ver на самом компаньоне, протокол 14+ | `localCommand*=""` | `reply` | 1.18.0, 1.19.0 |
| `setAdvertLatLong` | 14 | Обновить координаты в миллионных долях градуса | `latitude*=0`<br>`longitude*=0` | `success` | все |
| `setAdvertName` | 8 | Изменить имя отправителя объявлений и канальных сообщений | `name*=""` | `success` | все |
| `setAutoAddConfig` | 58 | Ограничить типы узлов и дальность автодобавления | `autoAddConfig*=0`<br>`autoAddMaxHops=0` | `success` | все |
| `setCustomVar` | 41 | Изменить существующую настройку датчика и проверить чтением | `varName*=""`<br>`varValue*=""` | `success` | все |
| `setDevicePin` | 37 | Задать шестизначный PIN или 0 | `pin*=0` | `success` | все |
| `setDeviceTime` | 6 | Установить Unix-время, при 0 взять время хоста | `epochSeconds=0` | `epochSeconds, success` | все |
| `setOtherParams` | 38 | Настроить приём контактов, раскрытие координат и ACK | `manualAddContacts=false`<br>`telemetryModeBase=0`<br>`telemetryModeLoc=0`<br>`telemetryModeEnv=0`<br>`advertLocPolicy=0`<br>`multiAcks=0` | `success` | все |
| `setPathHashMode` | 61 | Выбрать 1, 2 или 3 байта на переход режимом 0, 1 или 2 | `pathHashMode=0` | `success` | все |
| `setRadioParams` | 11 | Согласовать частоту и модуляцию, явно указать clientRepeat | `frequencyMhz*=869.525`<br>`bandwidthKhz*=250`<br>`spreadingFactor*=11`<br>`codingRate*=5`<br>`clientRepeat=false` | `success` | все |
| `setTuningParams` | 21 | Настроить задержку RX и ограничение эфирного времени | `rxDelayBase*=0`<br>`airtimeFactor*=1` | `success` | все |
| `setTxPower` | 12 | Задать мощность в дБм и прочитать фактическую | `txPower*=20` | `success` | все |
| `sign` | 33,34,35 | Подписать hex-данные ключом устройства без экспорта | `data*=""` | `signature` | все |
| `syncDeviceTime` | 6 | Синхронизировать часы с хостом n8n | — | `success` | все |

## contact

| Операция | CMD | Сценарий | Вход и значения по умолчанию | Поля ответа | Версии |
|---|---|---|---|---|---|
| `addOrUpdate` | 9 | Записать карточку. Пустой outPath означает direct без переходов | `publicKey*=""`<br>`name*=""`<br>`latitude*=0`<br>`longitude*=0`<br>`routeHashSize=1`<br>`type*=1`<br>`flags=0`<br>`lastAdvert=0`<br>`outPath=""` | `success` | все |
| `export` | 17 | Получить объявление для переноса, с пустым ключом экспортировать своё | `exportPublicKey=""` | `advert, advertPacketBytes` | все |
| `findByName` | 4 | Найти получателя по имени | `name*=""` | `advLat, advLon, advName, flags, lastAdvert, lastMod, outPath, outPathHashSize, outPathHops, publicKey, type` | все |
| `findByPublicKeyPrefix` | 4 | Сопоставить префикс входящего сообщения с контактом | `publicKeyPrefix*=""` | `advLat, advLon, advName, flags, lastAdvert, lastMod, outPath, outPathHashSize, outPathHops, publicKey, type` | все |
| `getAdvertPath` | 42 | Узнать путь последнего принятого объявления | `publicKey*=""` | `hashSize, hops, path, recvTimestamp` | все |
| `getByKey` | 30 | Проверить адресата по полному ключу | `publicKey*=""` | `advLat, advLon, advName, flags, lastAdvert, lastMod, outPath, outPathHashSize, outPathHops, publicKey, type` | все |
| `getAll` | 4 | Выгрузить адресную книгу или изменения после since | `incremental=false`<br>`since=0` при incremental=true | `[advLat, advLon, advName, flags, lastAdvert, lastMod, outPath, outPathHashSize, outPathHops, publicKey, type]`<br>или `contacts, mostRecentLastmod` | все |
| `import` | 18 | Добавить контакт из ранее экспортированного advertPacketBytes | `advertPacket*=""` | `success` | все |
| `remove` | 15 | Удалить запись по ключу | `publicKey*=""` | `success` | все |
| `resetPath` | 13 | Забыть маршрут и начать следующее обращение через flood | `publicKey*=""` | `success` | все |
| `setPath` | 4,9 | Закрепить маршрут из хешей шириной 1–3 байта, пустая строка задаёт ноль переходов | `publicKey*=""`<br>`routeHashSize=1`<br>`path=""` | `success` | все |
| `share` | 16 | Передать объявление известного контакта соседям | `publicKey*=""` | `success` | все |

## message

| Операция | CMD | Сценарий | Вход и значения по умолчанию | Поля ответа | Версии |
|---|---|---|---|---|---|
| `awaitDelivery` | — | Дождаться нового ACK по ackCode, при тайм-ауте delivered=false | `ackCode*=0`<br>`ackTimeoutMs=15000` | `ackCode, delivered, roundTrip` | все |
| `getWaiting` | 10 | Вычитать очередь целиком, каждое сообщение даёт отдельный item | — | `[contactMessage]` | все |
| `sendChannel` | 3 | Отправить текст, при reliableDelivery дождаться эха ретранслятора | `message*=""`<br>`channelIdx*=0`<br>`reliableDelivery=false`<br>`channelRetries=3` при reliableDelivery=true<br>`channelEchoTimeoutMs=8000` при reliableDelivery=true | `attempts, delivered, expectedPacketHash, firstHeardHashSize, firstHeardHops, firstHeardPath, firstHeardRssi, firstHeardSnr, firstRelayCandidates, firstRelayHashPrefix`<br>или `success` | все |
| `sendChannelWithNickname` | 65 | Указать автора одной передачи без изменения имени устройства | `message*=""`<br>`channelIdx*=0`<br>`nickname*=""`<br>`priority=0`<br>`reliableDelivery=false`<br>`channelRetries=3` при reliableDelivery=true<br>`channelEchoTimeoutMs=8000` при reliableDelivery=true | `attempts, channelIdx, delivered, firstHeardHashSize, firstHeardHops, firstHeardPath, firstHeardRssi, firstHeardSnr, firstRelayCandidates, firstRelayHashPrefix, nickname, packetBytes, packetHash, pathHashSize, success, truncated`<br>или `channelIdx, nickname, packetBytes, packetHash, pathHashSize, success, truncated` | все |
| `sendDirect` | 2 | Отправить личное сообщение, при потере ACK повторить по маршруту или flood | `contactPublicKey*=""`<br>`message*=""`<br>`txtType=0`<br>`reliableDelivery=false`<br>`ackTimeoutMs=15000` при reliableDelivery=true<br>`pathRetries=2` при reliableDelivery=true<br>`floodRetries=2` при reliableDelivery=true<br>`forceFlood=false` при reliableDelivery=true<br>`resetPathOnFloodFallback=true` при reliableDelivery=true | `ackCode, attempts, delivered, estTimeout, expectedAckCrc, phase, result, roundTrip`<br>или `ackCode, estTimeout, expectedAckCrc, result` | все |
| `sendDirectAwaitReply` | 2,10 | Дождаться ответа адресата, при тайм-ауте replied=false и reply=null | `contactPublicKey*=""`<br>`message*=""`<br>`txtType=0`<br>`reliableDelivery=false`<br>`ackTimeoutMs=15000` при reliableDelivery=true<br>`pathRetries=2` при reliableDelivery=true<br>`floodRetries=2` при reliableDelivery=true<br>`forceFlood=false` при reliableDelivery=true<br>`resetPathOnFloodFallback=true` при reliableDelivery=true<br>`replyTimeoutMs=30000` | `ackCode, attempts, delivered, estTimeout, expectedAckCrc, phase, replied, reply, result, roundTrip`<br>или `estTimeout, expectedAckCrc, replied, reply, result` | все |
| `syncNext` | 10 | Забрать один элемент очереди либо получить noMoreMessages=true | — | `contactMessage`<br>или `noMoreMessages` | все |

## channel

| Операция | CMD | Сценарий | Вход и значения по умолчанию | Поля ответа | Версии |
|---|---|---|---|---|---|
| `delete` | 32 | Очистить выбранный слот | `channelIdx*=0` | `success` | все |
| `findByName` | 31 | Проверить имя HOME и получить индекс перед передачей | `name*=""` | `channelIdx, name, secret` | все |
| `findBySecret` | 31 | Найти канал по известному секрету | `secret*=""` | `channelIdx, name, secret` | все |
| `get` | 31 | Проверить имя и секрет конкретного слота | `channelIdx*=0` | `channelIdx, name, secret` | все |
| `getAll` | 31 | Получить только настроенные каналы | — | `[channelIdx, name, secret]` | все |
| `sendData` | 62 | Передать двоичные данные заданного типа через flood или direct | `channelIdx*=0`<br>`routeHashSize=1` при routing=direct<br>`routing="flood"`<br>`path=""` при routing=direct<br>`dataType*=65535`<br>`payload*=""` | `success` | все |
| `set` | 32 | Записать имя и 16-байтовый секрет в слот | `name*=""`<br>`channelIdx*=0`<br>`secret*=""` | `success` | все |

## advert

| Операция | CMD | Сценарий | Вход и значения по умолчанию | Поля ответа | Версии |
|---|---|---|---|---|---|
| `flood` | 7 | Объявить о себе с ретрансляцией | — | `success` | все |
| `zeroHop` | 7 | Объявить о себе ближайшим соседям | — | `success` | все |

## diagnostics

| Операция | CMD | Сценарий | Вход и значения по умолчанию | Поля ответа | Версии |
|---|---|---|---|---|---|
| `awaitEvent` | — | Дождаться очередного push выбранного кода либо received=false | `resultTimeoutMs=30000`<br>`pushCode=130` | `publicKey` | все |
| `discoverPath` | 52 | Узнать оба направления пути либо получить found=false | `contactPublicKey*=""`<br>`resultTimeoutMs=30000` | `inPath, inPathHashSize, inPathHops, outPath, outPathHashSize, outPathHops, publicKeyPrefix` | все |
| `getTelemetry` | 39 | Запросить показания удалённого узла | `contactPublicKey*=""`<br>`extraTimeoutMs=5000` | `lppSensorData, publicKeyPrefix, telemetry` | все |
| `sendBinaryRequest` | 50 | Передать запрос в hex и дождаться ответа с тем же тегом | `contactPublicKey*=""`<br>`requestData*=""`<br>`decodeResponse=false`<br>`extraTimeoutMs=5000` | `decoded, responseData`<br>или `responseData` | все |
| `sendPathDiscovery` | 52 | Отправить запрос и обработать результат отдельным триггером | `contactPublicKey*=""` | `estTimeout, expectedAckCrc, result` | все |
| `sendRawData` | 25 | Передать RAW_CUSTOM с пустым или однобайтовым маршрутом | `path=""`<br>`rawData*=""` | `success` | все |
| `sendRawPacket` | 65 | Передать подготовленный пакет с заданным приоритетом | `rawPacket*=""`<br>`priority=0` | `success` | все |
| `tracePath` | 36 | Проверить SNR по переходам. Размер хеша в trace равен 1, 2, 4 или 8 | `traceTag=0`<br>`traceAuth=0`<br>`path*=""`<br>`pathHashSize=0`<br>`extraTimeoutMs=5000` | `authCode, flags, hashSize, hops, lastSnr, pathHashes, pathLen, pathSnrs, reserved, tag` | все |

## repeater

| Операция | CMD | Сценарий | Вход и значения по умолчанию | Поля ответа | Версии |
|---|---|---|---|---|---|
| `getAccessLevel` | 1,50 | Найти собственный префикс в ACL. При неоднозначности роль unknown | `contactPublicKey*=""`<br>`extraTimeoutMs=5000` | `permissions, publicKeyPrefix, role` | все |
| `getAccessList` | 50 | Получить список клиентов с правами администратора | `contactPublicKey*=""`<br>`extraTimeoutMs=5000` | `clients, count` | все |
| `getAvgMinMax` | 50 | Запросить историю у Sensor за интервал в секундах назад. Ответ в hex с опциональным разбором | `contactPublicKey*=""`<br>`extraTimeoutMs=5000`<br>`decodeHistory=false`<br>`startSecsAgo=3600`<br>`endSecsAgo=0` | `readings, responseData, timestamp`<br>или `responseData` | Sensor 1.19.0 |
| `getNeighbours` | 50 | Получить страницу соседей с выбранной сортировкой | `contactPublicKey*=""`<br>`extraTimeoutMs=5000`<br>`count=10`<br>`offset=0`<br>`orderBy=0`<br>`publicKeyPrefixLength=8` | `neighbours, totalNeighboursCount` | все |
| `getOwnerInfo` | 50 | Прочитать версию, имя и текст владельца | `contactPublicKey*=""`<br>`extraTimeoutMs=5000` | `firmwareVersion, nodeName, ownerInfo, raw` | все |
| `getStatus` | 27 | Проверить питание, дубликаты, ошибки и загрузку ретранслятора | `contactPublicKey*=""`<br>`extraTimeoutMs=5000` | `batteryMilliVolts, directDuplicates, errorEvents, errorFlags, floodDuplicates, lastRssi, lastSnr, noiseFloor, packetsReceived, packetsSent, publicKeyPrefix, rawBytes, receiveErrors, receivedDirect, receivedFlood, sentDirect, sentFlood, statusData, totalAirTimeSecs, totalRxAirTimeSecs, trailingBytes, txQueueLen, uptimeSecs` | все |
| `hasConnection` | 28 | Проверить keep-alive. Для определения прав использовать ACL | `contactPublicKey*=""` | `connected` | все |
| `login` | 26 | Авторизоваться перед административным запросом | `contactPublicKey*=""`<br>`password*=""` | `firmwareLevel, isAdmin, permissions, publicKeyPrefix, reserved, role, serverTimestamp` | все |
| `logout` | 29 | Закрыть локальную сессию | `contactPublicKey*=""` | `success` | все |
| `sendAnonReq` | 57 | Отправить анонимный запрос, получить подтверждение отправки | `contactPublicKey*=""`<br>`requestData*=""` | `estTimeout, expectedAckCrc, result` | все |
| `sendCliCommand` | 2,10 | Выполнить ver на удалённом узле и прочитать ответ | `contactPublicKey*=""`<br>`command*=""`<br>`replyTimeoutMs=30000` | `replied, response` | все |
| `sendControlData` | 55 | Передать управляющую дейтаграмму со старшим битом первого байта | `controlData*=""` | `success` | все |
| `subscribeTelemetry` | 50 | Запросить пороги и срок, сохранить выданный TTL | `contactPublicKey*=""`<br>`extraTimeoutMs=5000`<br>`pushTag*=4026531841`<br>`durationSeconds*=3600`<br>`minimumDeltas*="0174000a"` | `durationSeconds, pushTag, scopeName, subscribed` | 1.19.0 |
| `unsubscribeTelemetry` | 50 | Остановить подписку на выбранном узле | `contactPublicKey*=""`<br>`extraTimeoutMs=5000` | `subscribed` | 1.19.0 |

## floodScope

| Операция | CMD | Сценарий | Вход и значения по умолчанию | Поля ответа | Версии |
|---|---|---|---|---|---|
| `clearDefault` | 63 | Удалить сохранённую область распространения | — | `success` | все |
| `clear` | 54 | Убрать временное переопределение области | — | `success` | все |
| `forceUnscoped` | 54 | Передавать без области при наличии сохранённой настройки | — | `success` | все |
| `getDefault` | 64 | Прочитать имя и ключ области или два null | — | `key, name` | все |
| `setDefault` | 63 | Сохранить имя и транспортный ключ области | `transportKey*=""`<br>`scopeName*=""` | `success` | все |
| `set` | 54 | Временно ограничить распространение транспортным ключом | `transportKey*=""` | `success` | все |

## utilities

| Операция | CMD | Сценарий | Вход и значения по умолчанию | Поля ответа | Версии |
|---|---|---|---|---|---|
| `decode` | — | Разобрать захваченный кадр, проверить advert или отфильтровать тип | `packet*=""`<br>`payloadTypes=[]`<br>`channelKeys={}`<br>`identities={}`<br>`peerKeys={}`<br>`verifyAdverts=false` | `decrypted, hops, packet, packetHash, parsed, path, pathHashSize, pathHashes, payload, payloadType, payloadTypeName, payloadVersion, routeType, routeTypeName, transportCode1, transportCode2`<br>или `hops, packet, packetHash, parsed, path, pathHashSize, pathHashes, payload, payloadType, payloadTypeName, payloadVersion, routeType, routeTypeName, transportCode1, transportCode2`<br>или `hops, packet, packetHash, parsed, path, pathHashSize, pathHashes, payload, payloadType, payloadTypeName, payloadVersion, routeType, routeTypeName, transportCode1, transportCode2, undecryptedReason` | офлайн |
| `encodeAck` | — | Подготовить кадр подтверждения из четырёх байтов | `routeType=1`<br>`encodePath=""`<br>`transportCode1=0` при routeType=0/3<br>`transportCode2=0` при routeType=0/3<br>`ackCode*=""`<br>`encodePathHashSize=1` | `packet, packetBytes, packetHash, pathHashSize` | офлайн |
| `encodeAdvert` | — | Создать подписанное объявление с необязательными координатами | `privateKey*=""`<br>`advertName*=""`<br>`advertType=1`<br>`includeLocation=false`<br>`latitude=0` при includeLocation=true<br>`longitude=0` при includeLocation=true<br>`encodeTimestamp=0`<br>`routeType=1`<br>`encodePath=""`<br>`transportCode1=0` при routeType=0/3<br>`transportCode2=0` при routeType=0/3<br>`encodePathHashSize=1` | `appData, packet, packetBytes, packetHash, pathHashSize, publicKey, signature, timestamp` | офлайн |
| `encodeAnonRequest` | — | Подготовить анонимный запрос получателю | `routeType=1`<br>`encodePath=""`<br>`transportCode1=0` при routeType=0/3<br>`transportCode2=0` при routeType=0/3<br>`identityPrivateKey*=""`<br>`recipientPublicKey*=""`<br>`directData*=""`<br>`encodePathHashSize=1` | `packet, packetBytes, packetHash, pathHashSize, senderPublicKey` | офлайн |
| `encodeChannelData` | — | Упаковать двоичные данные для канала | `channelSecret*=""`<br>`dataType*=65535`<br>`data*=""`<br>`routeType=1`<br>`encodePath=""`<br>`transportCode1=0` при routeType=0/3<br>`transportCode2=0` при routeType=0/3<br>`encodePathHashSize=1` | `packet, packetBytes, packetHash, pathHashSize` | офлайн |
| `encodeChannelMessage` | — | Подготовить текст с именем автора и временем | `channelSecret*=""`<br>`encodeNickname*=""`<br>`encodeMessage*=""`<br>`encodeTimestamp=0`<br>`routeType=1`<br>`encodePath=""`<br>`transportCode1=0` при routeType=0/3<br>`transportCode2=0` при routeType=0/3<br>`encodePathHashSize=1` | `packet, packetBytes, packetHash, pathHashSize, timestamp, truncated` | офлайн |
| `encodeControlData` | — | Сформировать управляющий пакет | `routeType=1`<br>`encodePath=""`<br>`transportCode1=0` при routeType=0/3<br>`transportCode2=0` при routeType=0/3<br>`controlData*=""`<br>`encodePathHashSize=1` | `packet, packetBytes, packetHash, pathHashSize` | офлайн |
| `encodeDirectDatagram` | — | Подготовить адресный запрос или ответ | `routeType=1`<br>`encodePath=""`<br>`transportCode1=0` при routeType=0/3<br>`transportCode2=0` при routeType=0/3<br>`identityPrivateKey*=""`<br>`recipientPublicKey*=""`<br>`datagramType=0`<br>`directData*=""`<br>`encodePathHashSize=1` | `packet, packetBytes, packetHash, pathHashSize, senderPublicKey` | офлайн |
| `encodeDirectMessage` | — | Подготовить текст, команду CLI или сообщение комнаты | `routeType=1`<br>`encodePath=""`<br>`transportCode1=0` при routeType=0/3<br>`transportCode2=0` при routeType=0/3<br>`identityPrivateKey*=""`<br>`recipientPublicKey*=""`<br>`directMessage*=""`<br>`directTxtType=0`<br>`senderPrefix*=""` при directTxtType=2<br>`directAttempt=0`<br>`directTimestamp=0`<br>`encodePathHashSize=1` | `expectedAck, packet, packetBytes, packetHash, pathHashSize, senderPublicKey, timestamp` | офлайн |
| `encodeMultipart` | — | Обернуть часть сообщения и указать число оставшихся частей | `routeType=1`<br>`encodePath=""`<br>`transportCode1=0` при routeType=0/3<br>`transportCode2=0` при routeType=0/3<br>`multipartInnerType*=3`<br>`multipartRemaining=0`<br>`multipartInnerPayload*=""`<br>`encodePathHashSize=1` | `packet, packetBytes, packetHash, pathHashSize` | офлайн |
| `encodePathReturn` | — | Упаковать обратный маршрут и дополнительные данные | `routeType=1`<br>`encodePath=""`<br>`transportCode1=0` при routeType=0/3<br>`transportCode2=0` при routeType=0/3<br>`identityPrivateKey*=""`<br>`recipientPublicKey*=""`<br>`returnPath=""`<br>`pathExtraType=0`<br>`pathExtra=""`<br>`encodePathHashSize=1` | `packet, packetBytes, packetHash, pathHashSize, senderPublicKey` | офлайн |
| `encodeRawCustom` | — | Подготовить пользовательскую нагрузку типа 15 | `encodePayload*=""`<br>`routeType=1`<br>`encodePath=""`<br>`transportCode1=0` при routeType=0/3<br>`transportCode2=0` при routeType=0/3<br>`encodePathHashSize=1` | `packet, packetBytes, packetHash, pathHashSize` | офлайн |
| `encodeRawFrame` | — | Собрать кадр с заданными типом, версией и маршрутом | `encodePayload*=""`<br>`encodePayloadType*=15`<br>`payloadVersion=0`<br>`routeType=1`<br>`encodePath=""`<br>`transportCode1=0` при routeType=0/3<br>`transportCode2=0` при routeType=0/3<br>`encodePathHashSize=1` | `packet, packetBytes, packetHash, pathHashSize` | офлайн |
| `encodeTrace` | — | Сформировать маршрут трассировки с тегом | `traceTag=0`<br>`traceAuth=0`<br>`traceRoute*=""`<br>`traceHashSize=1` | `packet, packetBytes, packetHash, pathHashSize, tag` | офлайн |

## trigger

Каждый результат содержит поле event. Параметры триггера — `events*=["directMessage"]`, `pushTag*=4026531841` при events=telemetryPush, `manageSubscription*=false` при events=telemetryPush, `repeaterPublicKey*=""` при events=telemetryPush, manageSubscription=true, `durationSeconds*=3600` при events=telemetryPush, manageSubscription=true, `minimumDeltas*="0174000a"` при events=telemetryPush, manageSubscription=true. Для telemetryPush задайте отдельный тег для каждого источника. При manageSubscription=true нода продлевает подписку по выданному TTL.

| Событие | Push | Сценарий | Поля после event | Проверка |
|---|---|---|---|---|
| `binaryResponse` | 0x8C | Обрабатывать ответы и незапрошенные данные с проверкой тега | `reserved, responseData, tag` | все |
| `telemetryPush` | 0x8C | Записывать изменения показаний по уникальному pushTag | `lppSensorData, tag, telemetry, timestamp` | 1.19.0 |
| `directMessage` | 0x83 | Принять личный текст или сообщение комнаты с префиксом автора | `hops, publicKeyPrefix, senderPrefix, senderTimestamp, snr, text, txtType, via`<br>или `hops, publicKeyPrefix, senderTimestamp, snr, text, txtType, via` | все |
| `channelMessage` | 0x83 | Разделить автора, текст и исходную строку канала | `author, channelIdx, hops, rawText, senderTimestamp, snr, text, txtType, via` | все |
| `channelData` | 0x83 | Направить бинарные данные обработчику по dataType | `channelIdx, data, dataLen, dataType, hops, reserved1, reserved2, snr, via` | все |
| `advert` | 0x80 | Обновить известный контакт по ключу | `publicKey` | все |
| `newAdvert` | 0x8A | Проверить полную карточку перед добавлением | `advLat, advLon, advName, flags, lastAdvert, lastMod, outPath, outPathHashSize, outPathHops, publicKey, type` | все |
| `sendConfirmed` | 0x82 | Сопоставить ACK с исходящим сообщением | `ackCode, roundTrip` | все |
| `pathUpdated` | 0x81 | Перечитать маршрут изменившегося контакта | `publicKey` | все |
| `statusResponse` | 0x87 | Записать диагностические счётчики | `batteryMilliVolts, directDuplicates, errorEvents, errorFlags, floodDuplicates, lastRssi, lastSnr, noiseFloor, packetsReceived, packetsSent, publicKeyPrefix, rawBytes, receiveErrors, receivedDirect, receivedFlood, sentDirect, sentFlood, statusData, totalAirTimeSecs, totalRxAirTimeSecs, trailingBytes, txQueueLen, uptimeSecs` | все |
| `loginSuccess` | 0x85 | Продолжить сценарий после входа | `firmwareLevel, isAdmin, permissions, publicKeyPrefix, reserved, role, serverTimestamp` | все |
| `loginFail` | 0x86 | Обработать явный отказ входа | `publicKeyPrefix, reserved` | кадр парсера |
| `telemetryResponse` | 0x8B | Записать ответ на запрос показаний | `lppSensorData, publicKeyPrefix, telemetry` | все |
| `traceData` | 0x89 | Отобразить уровни сигнала по пути | `authCode, flags, hashSize, hops, lastSnr, pathHashes, pathLen, pathSnrs, reserved, tag` | все |
| `rawData` | 0x84 | Разобрать пользовательскую дейтаграмму | `lastRssi, lastSnr, payload, reserved` | все |
| `logRxData` | 0x88 | Передать сырой пакет в utilities.decode | `lastRssi, lastSnr, raw` | все |
| `pathDiscoveryResponse` | 0x8D | Сопоставить маршруты туда и обратно | `inPath, inPathHashSize, inPathHops, outPath, outPathHashSize, outPathHops, publicKeyPrefix` | все |
| `controlData` | 0x8E | Разобрать управляющие данные | `hops, payload, rssi, snr` | все |
| `contactDeleted` | 0x8F | Зафиксировать вытеснение старого контакта | `publicKey` | все |
| `contactsFull` | 0x90 | Предупредить о заполнении адресной книги | — | все |
