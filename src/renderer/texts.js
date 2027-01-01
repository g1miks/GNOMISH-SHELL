// The shell's texts in English and Russian: for its pages (window.TEXTS, tr()) and, through src/i18n.js, for the
// main process and its threads. Gnomish Center has its own in center/i18n.js. A value is a string, or a function
// of the values it shows. The language is `language` in prefs.json; prefs.js sets it here for the pages.
(function (root) {
  const en = {
    // the bar
    overview: 'Overview', systemMenu: 'System menu',
    netNone: 'No connection', netCable: (name) => 'Ethernet: ' + name, netWifi: (name) => 'Wi-Fi: ' + name,
    mouse: 'Mouse', headset: 'Headset',
    chargeTitle: (what, name, level, st) => `${what} ${name}: ${level}%` + (st === 'off' ? ' (asleep, last known level)' : st === 'charging' ? ', charging' : ''),
    micTitle: (muted, users) => `Microphone is ${muted ? 'off' : 'on'}, used by: ${users}. Click to turn it ${muted ? 'on' : 'off'}`,
    tipCable: 'Connected by cable', tipWifi: 'Connected over Wi-Fi', tipAsleep: 'asleep, last known level', tipCharging: 'charging', tipLow: 'time to charge',
    layoutTitle: (name) => 'Keyboard layout: ' + name, tipLayoutClick: (next) => 'click for ' + next,
    tipMic: (muted) => `Microphone is ${muted ? 'off' : 'on'}`, tipMicClick: (muted) => `click to turn ${muted ? 'on' : 'off'}`,
    recStarting: 'Recording…', recSaving: 'Saving…', recSaved: 'Recording saved', recShow: 'Show', recError: 'Recording failed',
    recStop: 'Stop recording', recStopKeys: 'Stop recording (Ctrl+Shift+Alt+R)', recStartKeys: 'Record the screen (Ctrl+Shift+Alt+R)',

    // the overview
    typeToSearch: 'Type to search', searchWindows: 'Search Windows', searchApps: 'Search apps', searching: 'Searching…', appsAndSettings: 'Apps and settings', files: 'Files', anApp: 'App', asAdmin: 'As administrator', adminOf: (name) => name + ' (Admin)', cmdName: 'Command Prompt', aConsole: 'Console', winSettings: 'Windows settings', winPanel: 'Control Panel', winSecurity: 'Windows Security', apps: 'Apps', nothingFound: 'No results', showApps: 'Show apps',
    page: (n) => 'Page ' + n, workspace: (n) => 'Workspace ' + n,
    open: 'Open', openAsAdmin: 'Open as administrator', newWindow: 'New window', pin: 'Pin to dock', unpin: 'Unpin from dock', hideApp: 'Hide from the app list',
    uninstall: 'Uninstall…', uninstallAsk: (name) => 'Uninstall ' + name + '?', uninstallOther: (app) => app + ' goes with it.',
    uninstallQuiet: 'It goes at once; to have it back, install it again.', uninstallOpens: 'Its own uninstaller opens and asks the rest.', uninstallDo: 'Uninstall',
    uninstallNone: 'Windows has no uninstaller for it.', uninstalling: 'Removing…', uninstallFailed: (name) => 'Could not uninstall ' + name, uninstallWhy: 'It is still there. Try the list of installed apps in Windows settings',
    close: 'Close', closeAll: (n) => `Close ${n} windows`,
    updated: (v) => 'Updated to version ' + v, updatedText: 'What is new: Gnomish Center → System',
    updateFailed: (v) => 'Version ' + v + ' did not start', updateFailedWhy: 'The previous version is back',
    endTask: 'End task', endTaskFailed: (name) => 'Could not end ' + name, endTaskWhy: 'Windows did not allow it: the app runs as administrator or is protected',

    // the menu of "Show apps", as Windows' own (Win+X)
    sysApps: 'Installed apps', sysPower: 'Power Options', sysEvents: 'Event Viewer', sysAbout: 'System', sysDevices: 'Device Manager',
    sysNetwork: 'Network Connections', sysDisks: 'Disk Management', sysComputer: 'Computer Management', sysTerminal: 'Terminal', sysTerminalAdmin: 'Terminal (Admin)',
    sysSearch: 'Search', sysRun: 'Run', sysLeave: 'Shut down or sign out', sysDesktop: 'Desktop',

    // calendar, player, notifications
    prevMonth: 'Previous month', nextMonth: 'Next month', prevTrack: 'Previous track', nextTrack: 'Next track', play: 'Play', pause: 'Pause',
    noNotifications: 'No notifications', noNotifAccess: 'No access to notifications (Settings → Privacy & security → Notifications)',
    clear: 'Clear', dismiss: 'Dismiss', notification: 'Notification',
    now: 'now', minutesAgo: (n) => n + ' min ago', yesterdayAt: (time) => 'yesterday, ' + time,

    // quick settings
    soundOutput: 'Sound output', soundOutputHint: (muted) => `Sound output (right-click to ${muted ? 'unmute' : 'mute'})`,
    volume: 'Volume', volumeOf: (name) => 'Volume: ' + name, mute: 'Mute', unmute: 'Unmute', muted: 'muted', percent: (n) => n + '%',
    programs: 'Programs', microphone: 'Microphone', noDevices: 'No devices found', noPrograms: 'No programs with sound',
    micOn: 'Turn microphone on', micOff: 'Turn microphone off', micIsOff: 'The microphone is off. ',
    micUsedBy: (users) => 'In use by: ' + users, micUnused: 'Not in use right now',
    center: 'Gnomish Center', lock: 'Lock', power: 'Power',
    taskbar: 'Taskbar', taskbarHidden: 'Hidden', taskbarShown: 'Shown', darkStyle: 'Dark style', hoverFocus: 'Focus on hover',
    hoverFocusHint: 'The window under the pointer becomes active without a click', taskManager: 'Task Manager', on: 'On', off: 'Off',
    sleep: 'Sleep', restartDots: 'Restart…', shutdownDots: 'Shut down…', logoutDots: 'Sign out…', quitShell: 'Close the shell', cancel: 'Cancel',
    restartAsk: 'Restart the computer?', shutdownAsk: 'Shut down the computer?', logoutAsk: 'Sign out?',
    appsWillClose: 'All open apps will be closed.', willSignOut: 'You will be signed out of Windows.',
    restart: 'Restart', shutdown: 'Shut down', logout: 'Sign out',

    // Wi-Fi in quick settings
    battery: 'Battery', wifiOff: 'Off', wifiNot: 'Not connected', wifiOn: 'Connected', wifiJoining: 'Connecting…', wifiSaved: 'Saved', wifiOpen: 'Open network',
    wifiSwitch: 'Turn Wi-Fi on or off', wifiLooking: 'Looking for networks…', wifiIsOff: 'Wi-Fi is off', wifiNothing: 'Wi-Fi does not answer', wifiSettings: 'Wi-Fi settings', back: 'Back',
    wifiDenied: 'Windows shows networks to apps only while location is on.', wifiAllow: 'Open location settings',
    wifiPassword: 'Password', wifiShow: 'Show the password', wifiJoin: 'Connect', wifiLeave: 'Disconnect', wifiForget: 'Forget',
    wifiWrong: 'Check the password and try again', wifiFailed: 'Could not connect', wifiByWindows: 'Needs Windows settings',

    // from the main process
    mouseLow: (level) => `Mouse battery is low: ${level}%`, headsetLow: (level) => `Headset battery is low: ${level}%`, timeToCharge: (name) => name + ' — time to charge it',
    unnamedMouse: 'Wireless mouse', unnamedHeadset: 'Wireless headset',
    systemSounds: 'System sounds', aProgram: 'A program', outputDevice: 'Output device',
    explorer: 'File Explorer', settings: 'Settings',
    recCannotStart: 'Could not start recording', recCannotSave: 'Could not save the recording', recEmpty: 'The recording is empty',
    recFolder: 'Screen Recordings', recFile: (stamp) => 'Screen recording ' + stamp,
  };

  const ru = {
    overview: 'Обзор', systemMenu: 'Системное меню',
    netNone: 'Нет подключения', netCable: (name) => 'Кабель: ' + name, netWifi: (name) => 'Wi-Fi: ' + name,
    mouse: 'Мышь', headset: 'Наушники',
    chargeTitle: (what, name, level, st) => `${what} ${name}: ${level} %` + (st === 'off' ? ' (спит, последнее значение)' : st === 'charging' ? ', заряжается' : ''),
    micTitle: (muted, users) => `Микрофон ${muted ? 'выключен' : 'включён'}, его использует: ${users}. Щелчок — ${muted ? 'включить' : 'выключить'}`,
    tipCable: 'Подключено по кабелю', tipWifi: 'Подключено по Wi-Fi', tipAsleep: 'спит, последнее значение', tipCharging: 'заряжается', tipLow: 'пора зарядить',
    layoutTitle: (name) => 'Раскладка: ' + name, tipLayoutClick: (next) => 'щёлкните: ' + next.toLowerCase(),
    tipMic: (muted) => `Микрофон ${muted ? 'выключен' : 'включён'}`, tipMicClick: (muted) => `щелчок — ${muted ? 'включить' : 'выключить'}`,
    recStarting: 'Запись…', recSaving: 'Сохранение…', recSaved: 'Запись сохранена', recShow: 'Показать', recError: 'Ошибка записи',
    recStop: 'Остановить запись', recStopKeys: 'Остановить запись (Ctrl+Shift+Alt+R)', recStartKeys: 'Запись экрана (Ctrl+Shift+Alt+R)',

    typeToSearch: 'Введите для поиска', searchWindows: 'Поиск в Windows', searchApps: 'Поиск приложений', searching: 'Ищу…', appsAndSettings: 'Приложения и параметры', files: 'Файлы', anApp: 'Приложение', asAdmin: 'От имени администратора', adminOf: (name) => name + ' (Администратор)', cmdName: 'Командная строка', aConsole: 'Консоль', winSettings: 'Параметры Windows', winPanel: 'Панель управления', winSecurity: 'Безопасность Windows', apps: 'Приложения', nothingFound: 'Ничего не найдено', showApps: 'Показать приложения',
    page: (n) => 'Страница ' + n, workspace: (n) => 'Рабочий стол ' + n,
    open: 'Открыть', openAsAdmin: 'Открыть от имени администратора', newWindow: 'Новое окно', pin: 'Закрепить на панели', unpin: 'Открепить от панели', hideApp: 'Скрыть из списка приложений',
    uninstall: 'Удалить с устройства…', uninstallAsk: (name) => 'Удалить «' + name + '»?', uninstallOther: (app) => 'Вместе с этим удалится «' + app + '».',
    uninstallQuiet: 'Удалится сразу, вернуть можно новой установкой.', uninstallOpens: 'Откроется программа удаления, дальше спросит она.', uninstallDo: 'Удалить',
    uninstallNone: 'Windows не знает, как это удалить.', uninstalling: 'Удаляется…', uninstallFailed: (name) => 'Не удалось удалить: ' + name, uninstallWhy: 'Приложение осталось. Попробуйте список установленных приложений в параметрах Windows',
    close: 'Закрыть', closeAll: (n) => `Закрыть все окна (${n})`,
    updated: (v) => 'Обновлено до версии ' + v, updatedText: 'Что нового: Gnomish Центр → «Система»',
    updateFailed: (v) => 'Версия ' + v + ' не запустилась', updateFailedWhy: 'Возвращена прежняя версия',
    endTask: 'Завершить задачу', endTaskFailed: (name) => 'Не удалось завершить: ' + name, endTaskWhy: 'Windows не разрешила: приложение запущено от администратора или защищено',

    sysApps: 'Установленные приложения', sysPower: 'Управление электропитанием', sysEvents: 'Просмотр событий', sysAbout: 'Система', sysDevices: 'Диспетчер устройств',
    sysNetwork: 'Сетевые подключения', sysDisks: 'Управление дисками', sysComputer: 'Управление компьютером', sysTerminal: 'Терминал', sysTerminalAdmin: 'Терминал (Администратор)',
    sysSearch: 'Найти', sysRun: 'Выполнить', sysLeave: 'Завершение работы или выход из системы', sysDesktop: 'Рабочий стол',

    prevMonth: 'Предыдущий месяц', nextMonth: 'Следующий месяц', prevTrack: 'Предыдущий трек', nextTrack: 'Следующий трек', play: 'Воспроизвести', pause: 'Пауза',
    noNotifications: 'Нет уведомлений', noNotifAccess: 'Нет доступа к уведомлениям (Параметры → Конфиденциальность → Уведомления)',
    clear: 'Очистить', dismiss: 'Убрать', notification: 'Уведомление',
    now: 'сейчас', minutesAgo: (n) => n + ' мин назад', yesterdayAt: (time) => 'вчера, ' + time,

    soundOutput: 'Вывод звука', soundOutputHint: (muted) => `Вывод звука (правая кнопка — ${muted ? 'включить' : 'выключить'} звук)`,
    volume: 'Громкость', volumeOf: (name) => 'Громкость: ' + name, mute: 'Выключить звук', unmute: 'Включить звук', muted: 'без звука', percent: (n) => n + ' %',
    programs: 'Программы', microphone: 'Микрофон', noDevices: 'Устройства не найдены', noPrograms: 'Нет программ со звуком',
    micOn: 'Включить микрофон', micOff: 'Выключить микрофон', micIsOff: 'Микрофон выключен. ',
    micUsedBy: (users) => 'Сейчас использует: ' + users, micUnused: 'Сейчас никто не использует',
    center: 'Gnomish Центр', lock: 'Заблокировать', power: 'Выключение',
    taskbar: 'Панель задач', taskbarHidden: 'Скрыта', taskbarShown: 'Показана', darkStyle: 'Тёмный стиль', hoverFocus: 'Фокус при наведении',
    hoverFocusHint: 'Окно под мышью становится активным без щелчка', taskManager: 'Диспетчер задач', on: 'Включён', off: 'Выключен',
    sleep: 'Ждущий режим', restartDots: 'Перезапустить…', shutdownDots: 'Выключить…', logoutDots: 'Завершить сеанс…', quitShell: 'Закрыть оболочку', cancel: 'Отмена',
    restartAsk: 'Перезапустить компьютер?', shutdownAsk: 'Выключить компьютер?', logoutAsk: 'Завершить сеанс?',
    appsWillClose: 'Все открытые приложения будут закрыты.', willSignOut: 'Вы выйдете из учётной записи Windows.',
    restart: 'Перезапустить', shutdown: 'Выключить', logout: 'Завершить сеанс',

    battery: 'Аккумулятор', wifiOff: 'Выключен', wifiNot: 'Не подключено', wifiOn: 'Подключено', wifiJoining: 'Подключение…', wifiSaved: 'Сохранена', wifiOpen: 'Открытая сеть',
    wifiSwitch: 'Включить или выключить Wi-Fi', wifiLooking: 'Поиск сетей…', wifiIsOff: 'Wi-Fi выключен', wifiNothing: 'Wi-Fi не отвечает', wifiSettings: 'Параметры Wi-Fi', back: 'Назад',
    wifiDenied: 'Windows показывает сети приложениям, только когда включено местоположение.', wifiAllow: 'Открыть параметры местоположения',
    wifiPassword: 'Пароль', wifiShow: 'Показать пароль', wifiJoin: 'Подключиться', wifiLeave: 'Отключиться', wifiForget: 'Забыть',
    wifiWrong: 'Проверьте пароль и попробуйте снова', wifiFailed: 'Не удалось подключиться', wifiByWindows: 'Нужны параметры Windows',

    mouseLow: (level) => `Мышь разряжается: ${level} %`, headsetLow: (level) => `Наушники разряжаются: ${level} %`, timeToCharge: (name) => name + ' — пора поставить на зарядку',
    unnamedMouse: 'Беспроводная мышь', unnamedHeadset: 'Беспроводные наушники',
    systemSounds: 'Системные звуки', aProgram: 'Программа', outputDevice: 'Устройство вывода',
    explorer: 'Проводник', settings: 'Параметры',
    recCannotStart: 'Не удалось начать запись', recCannotSave: 'Не удалось сохранить запись', recEmpty: 'Запись пуста',
    recFolder: 'Записи экрана', recFile: (stamp) => 'Запись экрана от ' + stamp,
  };

  const LANGS = { en, ru };
  const text = (lang, key, ...args) => {
    const v = (LANGS[lang] || en)[key] ?? en[key];
    if (v === undefined) throw new Error('no text: ' + key);
    return typeof v === 'function' ? v(...args) : v;
  };

  // Dates and times. The clock has 24 hours in both languages, as it always had.
  const LOCALES = { en: 'en-US', ru: 'ru-RU' };
  const formats = {};
  function dates(lang) {
    const loc = LOCALES[lang] || LOCALES.en;
    if (formats[loc]) return formats[loc];
    const f = (o) => { const d = new Intl.DateTimeFormat(loc, o); return (x) => d.format(x); };
    const capital = (s) => s[0].toUpperCase() + s.slice(1);
    const wd = f({ weekday: 'short' }), weekday = f({ weekday: 'long' }), month = f({ month: 'long' }), full = f({ day: 'numeric', month: 'long', year: 'numeric' });
    return formats[loc] = {
      time: f({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
      seconds: f({ hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }),
      day: f({ day: 'numeric', month: 'short' }),
      weekdayShort: wd,
      weekday: (d) => capital(weekday(d)),
      month: (d) => capital(month(d)),
      full: (d) => full(d).replace(' г.', ''),
      // Monday first; 1 January 2024 was one.
      weekHeads: [1, 2, 3, 4, 5, 6, 7].map((n) => capital(wd(new Date(2024, 0, n)))),
    };
  }

  if (typeof module === 'object' && module.exports) { module.exports = { LANGS, text, dates }; return; }

  // ---- in a page: elements say which text they show: data-t (content), data-t-title, data-t-label, data-t-placeholder
  let lang = 'en';
  const ATTRS = { tTitle: 'title', tLabel: 'aria-label', tPlaceholder: 'placeholder' };
  function localize(el) {
    for (const x of el.querySelectorAll('[data-t]')) x.textContent = text(lang, x.dataset.t);
    for (const [key, attr] of Object.entries(ATTRS)) {
      for (const x of el.querySelectorAll('[data-t-' + attr.replace('aria-', '') + ']')) x.setAttribute(attr, text(lang, x.dataset[key]));
    }
  }
  root.tr = (key, ...args) => text(lang, key, ...args);
  root.TEXTS = {
    get lang() { return lang; },
    get dates() { return dates(lang); },
    datesIn: dates,
    text,
    // The page is drawn anew by its own script on the 'language' event; what is marked in its HTML, here.
    set(next) {
      if (!LANGS[next] || next === lang) return;
      lang = next;
      document.documentElement.lang = lang;
      localize(document);
      root.dispatchEvent(new CustomEvent('language'));
    },
  };
})(typeof window === 'object' ? window : globalThis);
