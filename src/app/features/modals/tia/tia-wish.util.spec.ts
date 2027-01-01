import { describe, expect, it } from 'vitest';
import en from '../../../../../resources/i18n/en-US/main.json';
import es from '../../../../../resources/i18n/es-ES/main.json';
import fr from '../../../../../resources/i18n/fr-FR/main.json';
import ja from '../../../../../resources/i18n/ja-JP/main.json';
import pt from '../../../../../resources/i18n/pt-BR/main.json';
import ru from '../../../../../resources/i18n/ru-RU/main.json';
import sk from '../../../../../resources/i18n/sk-SK/main.json';
import tr from '../../../../../resources/i18n/tr-TR/main.json';
import uk from '../../../../../resources/i18n/uk-UA/main.json';
import zhCN from '../../../../../resources/i18n/zh-CN/main.json';
import zhTW from '../../../../../resources/i18n/zh-TW/main.json';
import {
  changedCron,
  countMentions,
  findPlace,
  mentions,
  readFind,
  readSpeed,
  ReadWish,
  readWish,
  WishContext,
  without,
} from './tia-wish.util';

describe('mentions', () => {
  it('finds a phrase at the start of a word, with any ending', () => {
    expect(mentions('backing up my photos', 'photo')).toBe(true);
    expect(mentions('telephoto lens', 'photo')).toBe(false);
    expect(mentions('резервная копия', 'резерв')).toBe(true);
    expect(mentions('yedeğini şifrele', 'şifre')).toBe(true);
  });

  it('can ask for the whole word', () => {
    expect(mentions('from box to nas', 'box', true)).toBe(true);
    expect(mentions('boxes', 'box', true)).toBe(false);
  });

  it('knows where a word ends, and lets one word stand between two others', () => {
    expect(mentions('gdrive bağla', 'bağla|')).toBe(true);
    expect(mentions('gdrive bağlantısını kes', 'bağla|')).toBe(false);
    expect(mentions('empty gdrive trash', 'empty {} trash')).toBe(true);
    expect(mentions('empty trash', 'empty {} trash')).toBe(false);
  });

  it('looks anywhere in languages that write no spaces', () => {
    expect(mentions('写真をバックアップしたい', 'バックアップ')).toBe(true);
    expect(mentions('我想备份照片', '备份')).toBe(true);
    expect(mentions('写真をgdriveに', 'gdrive', true)).toBe(true);
  });

  it('takes the phrase as it is written', () => {
    expect(mentions('c++ files', 'c++')).toBe(true);
    expect(mentions('ccc', 'c+')).toBe(false);
  });
});

describe('without', () => {
  it('leaves the words that carry the meaning, as they were written', () => {
    expect(without('How do I change the Theme', 'how do i, change, the')).toBe('Theme');
    expect(without('Temayı nasıl değiştiririm', 'nasıl, değiştiririm')).toBe('Temayı');
    expect(without('怎么更改主题', '怎么, 更改')).toBe('主题');
    expect(without('theme', '')).toBe('theme');
  });
});

describe('countMentions', () => {
  it('counts the phrases of a list, with the commas of any language', () => {
    expect(countMentions('back up and keep a copy', 'back up, copy, share')).toBe(2);
    expect(countMentions('备份并同步', '备份、同步，共享')).toBe(2);
    expect(countMentions('anything', '')).toBe(0);
  });
});

describe('the words for what goes on in the app', () => {
  /** When is the next one, what was the last one, how much space, add a cloud, update, help, start, logs, trash, restart, again. */
  const questions = {
    en: [
      en,
      ['when does my next backup run?', 'when will the photos be backed up'],
      ['when did my last backup run?', 'did my backup finish'],
      ['how much space do I have left?', 'how full is Holiday'],
      'I want to add a cloud',
      'is there an update?',
      'help me',
      'start Holiday',
      'show me the logs',
      'empty the trash',
      'restart rclone',
      'restart Holiday',
    ],
    es: [
      es,
      ['¿cuándo se ejecuta la próxima copia?', '¿cuándo será la siguiente?'],
      ['¿cuándo se hizo la última copia?', '¿ha terminado la copia?'],
      ['¿cuánto espacio me queda?', '¿cuánto espacio libre hay?'],
      'quiero añadir una nube',
      '¿hay alguna actualización?',
      'ayuda',
      'inicia Holiday',
      'muéstrame los registros',
      'vacía la papelera',
      'reinicia rclone',
      'vuelve a ejecutar Holiday',
    ],
    fr: [
      fr,
      ['quand est-ce que la sauvegarde se lance ?', 'prochaine sauvegarde'],
      ['quand a eu lieu la dernière sauvegarde ?', 'la sauvegarde est-elle terminée ?'],
      ['combien d’espace me reste-t-il ?', "combien d'espace libre"],
      'je veux ajouter un cloud',
      'y a-t-il une mise à jour ?',
      'aide-moi',
      'lance Holiday',
      'montre-moi les logs',
      'vide la corbeille',
      'redémarre rclone',
      'relance Holiday',
    ],
    ja: [
      ja,
      ['次のバックアップはいつ？', 'いつバックアップされますか'],
      ['前回のバックアップはいつ？', 'バックアップは終わった？'],
      ['空き容量はどれくらい？', '容量はあとどれくらい'],
      'クラウドを追加したい',
      'アップデートはある？',
      '使い方を教えて',
      'Holidayを開始して',
      'ログを見せて',
      'ゴミ箱を空にして',
      'rcloneを再起動して',
      'Holidayを再実行して',
    ],
    pt: [
      pt,
      ['quando vai rodar o próximo backup?', 'quando será o backup'],
      ['quando foi o último backup?', 'o backup já terminou?'],
      ['quanto espaço ainda tenho?', 'espaço livre'],
      'quero adicionar uma nuvem',
      'tem alguma atualização?',
      'me ajuda',
      'inicie Holiday',
      'quero ver os logs',
      'esvazie a lixeira',
      'reinicie o rclone',
      'reinicie Holiday',
    ],
    ru: [
      ru,
      ['когда будет следующая копия?', 'когда запустится копирование'],
      ['когда была последняя копия?', 'когда был последний запуск'],
      ['сколько места осталось?', 'сколько свободного места'],
      'хочу добавить облако',
      'есть обновления?',
      'помоги мне',
      'запусти Holiday',
      'покажи журнал',
      'очисти корзину',
      'перезапусти rclone',
      'перезапусти Holiday',
    ],
    sk: [
      sk,
      ['kedy sa spustí ďalšia záloha?', 'kedy bude záloha'],
      ['kedy bola posledná záloha?', 'kedy sa naposledy zálohovalo'],
      ['koľko miesta mi zostáva?', 'koľko voľného miesta mám'],
      'chcem pridať cloud',
      'je nejaká aktualizácia?',
      'pomôž mi',
      'spusti Holiday',
      'ukáž mi záznamy',
      'vyprázdni kôš',
      'reštartuj rclone',
      'reštartuj Holiday',
    ],
    tr: [
      tr,
      ['yedeğim ne zaman çalışacak?', 'sıradaki yedek ne zaman'],
      ['son yedek ne zaman alındı?', 'yedekleme bitti mi'],
      ['ne kadar yerim kaldı?', 'Holiday ne kadar dolu'],
      'bulut eklemek istiyorum',
      'güncelleme var mı?',
      'yardım et',
      "Holiday'i başlat",
      'logları göster',
      'çöp kutusunu boşalt',
      "rclone'u yeniden başlat",
      "Holiday'i yeniden başlat",
    ],
    uk: [
      uk,
      ['коли буде наступна копія?', 'коли запуститься копіювання'],
      ['коли була остання копія?', 'коли був останній запуск'],
      ['скільки місця залишилося?', 'скільки вільного місця'],
      'хочу додати хмару',
      'чи є оновлення?',
      'допоможи мені',
      'запусти Holiday',
      'покажи журнал',
      'очисти кошик',
      'перезапусти rclone',
      'перезапусти Holiday',
    ],
    zhCN: [
      zhCN,
      ['下次备份是什么时候？', '什么时候备份'],
      ['上次备份是什么时候？', '备份完了吗'],
      ['还剩多少空间？', '可用空间有多少'],
      '我想添加云盘',
      '有更新吗？',
      '帮助',
      '启动Holiday',
      '查看日志',
      '清空回收站',
      '重启rclone',
      '重新运行Holiday',
    ],
    zhTW: [
      zhTW,
      ['下次備份是什麼時候？', '什麼時候備份'],
      ['上次備份是什麼時候？', '備份完了嗎'],
      ['還剩多少空間？', '可用空間有多少'],
      '我想新增雲端',
      '有更新嗎？',
      '你能做什麼',
      '啟動Holiday',
      '查看日誌',
      '清空垃圾桶',
      '重新啟動rclone',
      '重新執行Holiday',
    ],
  } as const;

  it.each(Object.entries(questions))(
    'are understood in %s',
    (_, [{ modals }, next, last, space, add, update, help, start, logs, trash, restart, again]) => {
      const { ask, called } = modals.tia;
      for (const text of next) expect(countMentions(text, ask.next), text).toBeGreaterThan(0);
      for (const text of last) expect(countMentions(text, ask.last), text).toBeGreaterThan(0);
      for (const text of space) expect(countMentions(text, ask.space), text).toBeGreaterThan(0);
      expect(countMentions(add, called.createNewRemote), add).toBeGreaterThan(0);
      expect(countMentions(update, called.about), update).toBeGreaterThan(0);
      expect(countMentions(help, called.tour), help).toBeGreaterThan(0);
      expect(countMentions(logs, ask.logs), logs).toBeGreaterThan(0);
      expect(countMentions(trash, ask.trash), trash).toBeGreaterThan(0);
      expect(countMentions(restart, called.restartEngine), restart).toBeGreaterThan(0);
      for (const text of [start, again]) {
        expect(without(text, ask.skip).replace(/['’]i$/, ''), text).toBe('Holiday');
      }
      // None of them is about another one, and a wish to back up asks nothing.
      expect(countMentions(next[0], ask.last), next[0]).toBe(0);
      expect(countMentions(last[0], ask.next), last[0]).toBe(0);
      const backup = modals.tia.plan.examples.backup;
      for (const words of [ask.next, ask.last, ask.space, ask.logs, ask.trash, ask.thanks]) {
        expect(countMentions(backup, words), backup).toBe(0);
      }
    }
  );

  it.each([
    [en, 'my disk is full', 'my laptop', 'my cloud is full'],
    [es, 'mi disco está lleno', 'mi portátil', 'mi nube está llena'],
    [fr, 'mon disque est plein', 'mon ordinateur', 'mon cloud est plein'],
    [ja, 'ディスクがいっぱいです', 'このパソコン', 'クラウドの空き容量は'],
    [pt, 'meu disco está cheio', 'meu computador', 'minha nuvem está cheia'],
    [ru, 'мой диск заполнен', 'на компьютере', 'моё облако заполнено'],
    [sk, 'môj disk je plný', 'v počítači', 'môj cloud je plný'],
    [tr, 'diskim doldu', 'bilgisayarımda', 'bulutum doldu'],
    [uk, 'мій диск заповнений', "на комп'ютері", 'моя хмара заповнена'],
    [zhCN, '我的硬盘满了', '我的电脑', '我的网盘满了'],
    [zhTW, '我的硬碟快滿了', '我的電腦', '我的雲端滿了'],
  ] as const)('tell a full disk from a full cloud', ({ modals }, disk, machine, cloud) => {
    const { ask } = modals.tia;
    expect(countMentions(disk, ask.disk), disk).toBeGreaterThan(0);
    expect(countMentions(machine, ask.machine), machine).toBeGreaterThan(0);
    expect(countMentions(cloud, ask.space), cloud).toBeGreaterThan(0);
    expect(countMentions(cloud, ask.disk), cloud).toBe(0);
    expect(countMentions(modals.tia.plan.examples.backup, ask.disk)).toBe(0);
  });
});

describe('findPlace', () => {
  const gdrive = { name: 'Work', type: 'drive' };
  const nas = { name: 'nas', type: 'sftp' };
  const drive = { name: 'drive', description: 'Google Drive' };
  const box = { name: 'box', description: 'Box' };
  const local = { name: 'local', description: 'Local Disk' };
  const providers = [drive, box, local];

  it('takes the word for a file in another language for no cloud', () => {
    const clouds = [
      { name: 'dosya', description: 'dosya.dev' },
      { name: 'fichier', description: '1Fichier' },
    ];
    expect(findPlace('dosya gönder', [], clouds)).toEqual({});
    expect(findPlace('envoyer un fichier', [], clouds)).toEqual({});
    expect(findPlace('envoyer vers 1fichier', [], clouds).provider?.name).toBe('fichier');
  });

  it('finds a remote by its name, before a provider that is not there', () => {
    expect(findPlace('back up nas to google drive', [nas], providers)).toEqual({ remote: nas });
  });

  it('finds the remote of the provider that is named', () => {
    expect(findPlace('something like google drive', [nas, gdrive], providers)).toEqual({
      remote: gdrive,
    });
  });

  it('gives the provider when there is no remote of it', () => {
    expect(findPlace('open my box', [gdrive], providers)).toEqual({ provider: box });
  });

  it('does not take an everyday word for a provider', () => {
    expect(findPlace('use it like a drive on a local folder', [gdrive], providers)).toEqual({});
  });
});

interface Questions {
  modals: { tia: { ask: { find: string }; words: { place: WishContext['words']['place'] } } };
}

describe('readFind', () => {
  const remotes = [{ name: 'gdrive', type: 'drive' }];
  const find = (text: string, { modals: { tia } }: Questions): unknown =>
    readFind(text, tia.ask.find, remotes, tia.words.place);

  it('takes the name of the file and the remote out of the question', () => {
    const found = { name: 'Report.pdf', remote: 'gdrive' };
    expect(find('find Report.pdf in gdrive', en)).toEqual(found);
    expect(find("gdrive'da Report.pdf bul", tr)).toEqual(found);
    expect(find('在gdrive里查找Report.pdf', zhCN)).toEqual(found);
    expect(find('search for holiday photos', en)).toEqual({ name: 'holiday photos' });
  });

  it('is no question for a file without the word for it, or without a name', () => {
    expect(find('Report.pdf in gdrive', en)).toBeNull();
    expect(find('find', en)).toBeNull();
  });
});

interface Language {
  readonly lang: string;
  readonly texts: {
    modals: {
      tia: {
        ask: { running: string; failed: string };
        called: Record<'tip:crypt' | 'tip:link' | 'tip:dryRun' | 'bandwidth_limit', string>;
        wishes: Record<string, string>;
        words: unknown;
        plan: { examples: Record<string, string>; gaps: { speed: string } };
      };
    };
  };
  /** What the desktop of that language calls Documents and Pictures. */
  readonly documents: string;
  readonly pictures: string;
}

const LANGUAGES: readonly Language[] = [
  { lang: 'en-US', texts: en, documents: 'Documents', pictures: 'Pictures' },
  { lang: 'es-ES', texts: es, documents: 'Documentos', pictures: 'Imágenes' },
  { lang: 'fr-FR', texts: fr, documents: 'Documents', pictures: 'Images' },
  { lang: 'ja-JP', texts: ja, documents: 'ドキュメント', pictures: '画像' },
  { lang: 'pt-BR', texts: pt, documents: 'Documentos', pictures: 'Imagens' },
  { lang: 'ru-RU', texts: ru, documents: 'Документы', pictures: 'Изображения' },
  { lang: 'sk-SK', texts: sk, documents: 'Dokumenty', pictures: 'Obrázky' },
  { lang: 'tr-TR', texts: tr, documents: 'Belgeler', pictures: 'Resimler' },
  { lang: 'uk-UA', texts: uk, documents: 'Документи', pictures: 'Зображення' },
  { lang: 'zh-CN', texts: zhCN, documents: '文档', pictures: '图片' },
  { lang: 'zh-TW', texts: zhTW, documents: '文件', pictures: '圖片' },
];

const contextOf = (
  { lang, texts, documents, pictures }: Language,
  changes: Partial<WishContext> = {}
): WishContext => ({
  lang,
  goals: texts.modals.tia.wishes,
  words: texts.modals.tia.words as WishContext['words'],
  remotes: [
    { name: 'gdrive', type: 'drive' },
    { name: 'nas', type: 'sftp' },
  ],
  providers: [
    { name: 'drive', description: 'Google Drive' },
    { name: 'onedrive', description: 'Microsoft OneDrive' },
    { name: 'sftp', description: 'SSH/SFTP' },
  ],
  home: { path: '/home/me', folders: [documents, pictures, 'Projects', 'Download'] },
  ...changes,
});

const ENGLISH = LANGUAGES[0];
const TURKISH = LANGUAGES[7];

const read = (text: string, changes?: Partial<WishContext>, language = ENGLISH): ReadWish | null =>
  readWish(text, contextOf(language, changes));

/** "Encrypt my files", "share a link", "what will be deleted", "how long will it take" and "everything ok?". */
const HOW: readonly (readonly string[])[] = [
  [
    'encrypt my files',
    'share a link to a file',
    'what will be deleted',
    'how long will it take',
    'is everything ok',
  ],
  [
    'cifrar mis archivos',
    'compartir un enlace',
    'qué se borrará',
    '¿cuánto falta?',
    '¿está todo bien?',
  ],
  [
    'chiffrer mes fichiers',
    'partager un lien',
    "qu'est-ce qui sera supprimé",
    'combien de temps ça prend',
    'est-ce que tout va bien',
  ],
  [
    'ファイルを暗号化したい',
    'リンクを共有したい',
    '何が削除されますか',
    'あとどれくらいかかる',
    '状態は大丈夫？',
  ],
  [
    'criptografar meus arquivos',
    'compartilhar um link',
    'o que será excluído',
    'quanto falta',
    'está tudo certo?',
  ],
  [
    'зашифровать мои файлы',
    'как поделиться ссылкой',
    'что будет удалено',
    'сколько осталось',
    'всё в порядке?',
  ],
  [
    'zašifrovať moje súbory',
    'zdieľať odkaz',
    'čo sa vymaže',
    'ako dlho to potrvá',
    'je všetko v poriadku?',
  ],
  [
    'dosyalarımı şifrele',
    'bir dosyanın linkini paylaş',
    'ne silineceğini görmek istiyorum',
    'ne kadar kaldı',
    'her şey yolunda mı',
  ],
  [
    'зашифрувати мої файли',
    'як поділитися посиланням',
    'що буде видалено',
    'скільки залишилося',
    'чи все гаразд',
  ],
  ['加密我的文件', '怎么分享链接', '会删除什么', '还要多久', '状态正常吗'],
  ['加密我的檔案', '怎麼分享連結', '會刪除什麼', '還要多久', '狀態正常嗎'],
];

describe('how something is done, and how it goes', () => {
  it.each(LANGUAGES.map((language, index) => ({ ...language, how: HOW[index] })))(
    'is understood in $lang, and is no plan',
    ({ how, ...language }) => {
      const { ask, called } = language.texts.modals.tia;
      const lists = [
        called['tip:crypt'],
        called['tip:link'],
        called['tip:dryRun'],
        ask.running,
        ask.failed,
      ];
      how.forEach((text, index) => {
        expect(countMentions(text, lists[index]), text).toBeGreaterThan(0);
        expect(read(text, {}, language), text).toBeNull();
      });
    }
  );
});

/** Letting go of a remote, and stopping a backup, as people of the languages above write it. */
const ENDINGS: readonly (readonly [disconnect: string, stop: string])[] = [
  ['disconnect gdrive', 'stop backing up my photos'],
  ['desconectar gdrive', 'detener la copia de mis fotos'],
  ['déconnecter gdrive', 'arrêter la sauvegarde de mes photos'],
  ['gdriveを切断', '写真のバックアップを停止'],
  ['desconectar gdrive', 'parar o backup das minhas fotos'],
  ['размонтировать gdrive', 'остановить копирование фото'],
  ['odpojiť gdrive', 'zastaviť zálohovanie fotiek'],
  ['gdrive bağlantısını kes', 'fotoğrafları yedeklemeyi durdur'],
  ["від'єднати gdrive", 'зупинити копіювання фото'],
  ['断开gdrive', '停止备份照片'],
  ['中斷gdrive連線', '停止備份照片'],
];

describe('what ends something', () => {
  it.each(LANGUAGES.map((language, index) => ({ ...language, ending: ENDINGS[index] })))(
    'is no plan, and is answered by what runs, in $lang',
    ({ ending, ...language }) => {
      for (const text of ending) {
        expect(read(text, {}, language), text).toBeNull();
        expect(countMentions(text, language.texts.modals.tia.ask.running), text).toBeGreaterThan(0);
      }
    }
  );
});

describe('readWish', () => {
  describe.each(LANGUAGES)('in $lang', language => {
    const { examples } = language.texts.modals.tia.plan;
    const example = (key: string, changes?: Partial<WishContext>): ReadWish | null =>
      read(examples[key].replace('{{remote}}', 'gdrive'), changes, language);
    const pictures = `/home/me/${language.pictures}`;
    const documents = `/home/me/${language.documents}`;

    it('reads the backup it suggests to write', () => {
      const wish = example('backup');
      expect(wish).toMatchObject({
        jobs: [{ goal: 'backup', answers: {}, localPath: pictures, cloud: { remote: 'gdrive' } }],
        gaps: [],
      });
      expect(wish?.jobs).toHaveLength(1);
      expect(wish?.time?.schedule.cron).toMatch(/^0 (18|22) \* \* \*$/);
    });

    it('reads the folder that is open', () => {
      expect(example('here', { here: { localPath: '/data/work' } })).toMatchObject({
        jobs: [{ goal: 'backup', localPath: '/data/work', cloud: { remote: 'gdrive' } }],
        time: { schedule: { cron: '0 18 * * 5' } },
        gaps: [],
      });
      expect(example('here', { here: { remote: 'nas', path: 'work' } })).toMatchObject({
        jobs: [
          {
            goal: 'migrate',
            answers: { keepOld: 'keep' },
            cloud: { remote: 'nas', path: 'work' },
            target: { remote: 'gdrive' },
          },
        ],
        time: { schedule: { cron: '0 18 * * 5' } },
      });
    });

    it('reads the workflow it suggests to write', () => {
      const wish = example('chain');
      expect(
        wish?.jobs.map(({ goal, localPath, cloud }) => [goal, localPath, cloud?.remote])
      ).toEqual([
        ['backup', documents, 'gdrive'],
        ['backup', pictures, 'gdrive'],
      ]);
      expect(wish).toMatchObject({ notify: true, goOn: false, time: null, gaps: [] });
    });

    it('reads the share it suggests to write', () => {
      expect(example('tv')).toMatchObject({
        jobs: [{ goal: 'share', answers: { device: 'tv' }, cloud: { remote: 'gdrive' } }],
        gaps: [],
      });
    });

    it('has a phrase for everything it can read', () => {
      const lists = (node: unknown): string[] =>
        typeof node === 'string' ? [node] : Object.values(node as object).flatMap(lists);
      expect(lists(language.texts.modals.tia.words).filter(text => !text.trim())).toEqual([]);
    });
  });

  it('takes a cloud without a name for the one that is there, in every language', () => {
    const only = { remotes: [{ name: 'gdrive', type: 'drive' }], remoteHere: undefined };
    expect(read('Mount my remote', only)).toMatchObject({
      vague: true,
      jobs: [{ goal: 'access', cloud: { remote: 'gdrive' }, said: { cloud: 'remote' } }],
    });
    expect(read('sync my remote', only)?.jobs[0].goal).toBe('devices');
    for (const texts of [en, es, fr, ja, pt, ru, sk, tr, uk, zhCN, zhTW]) {
      const { words, wishes: goals } = texts.modals.tia;
      for (const cloud of words.cloud.split(', ')) {
        expect(read(`mount ${cloud}`, { ...only, words, goals })?.jobs[0], cloud).toMatchObject({
          goal: 'access',
          cloud: { remote: 'gdrive' },
        });
      }
    }
    // With several, one has to be picked.
    expect(read('mount my remote', { remoteHere: undefined })?.jobs[0].cloud).toBeUndefined();
  });

  it('is no wish as long as a word says nothing more', () => {
    for (const text of ['', 'backup', 'photos', 'gdrive', 'gdrive photos', 'dark mode', 'sync']) {
      expect(read(text)).toBeNull();
    }
  });

  it.each([
    ['at 9', '0 9 * * *'],
    ['every day at 21:30', '30 21 * * *'],
    ['every day at 9:15 pm', '15 21 * * *'],
    ['at 12 am', '0 0 * * *'],
    ['every evening at 8', '0 20 * * *'],
    ['every night at 2', '0 2 * * *'],
    ['at 9 and at 17', '0 9,17 * * *'],
    ['every monday and thursday at 7', '0 7 * * 1,4'],
    ['on weekdays', '0 18 * * 1-5'],
    ['every weekend in the morning', '0 9 * * 0,6'],
    ['once a week', '0 18 * * 0'],
    ['every month', '0 18 1 * *'],
    ['hourly', '0 * * * *'],
    ['every 2 hours', '0 */2 * * *'],
    ['every 15 minutes', '*/15 * * * *'],
  ])('reads the time in "%s"', (when, cron) => {
    expect(read(`back up my photos to gdrive ${when}`)?.time).toMatchObject({
      said: expect.stringContaining(when.split(' ')[0]) as string,
      schedule: { cron, watch: false, startup: false },
    });
  });

  it('leaves a job to be started by hand when its time would run at uneven hours', () => {
    expect(read('back up my photos to gdrive every 7 hours')?.time).toMatchObject({
      said: 'every 7 hours',
      schedule: { cron: null, watch: false, startup: false },
      problem: 'noTime',
    });
  });

  it('gives no time for one that does not exist', () => {
    for (const when of ['every 0 minutes', 'at 30', 'at 9:75']) {
      expect(read(`back up my photos to gdrive ${when}`)?.time?.schedule.cron ?? null).toBeNull();
    }
  });

  it.each([
    ['at eight thirty', '30 8 * * *'],
    ['at nine', '0 9 * * *'],
    ['on the 15th', '0 18 15 * *'],
    ['every evening at 8:30', '30 20 * * *'],
  ])('reads the time in words in "%s"', (when, cron) => {
    expect(read(`back up my photos to gdrive ${when}`)?.time?.schedule.cron).toBe(cron);
  });

  it('knows the half hour of other languages', () => {
    expect(read("belgelerimi gdrive'a akşam 8 buçukta yedekle", {}, TURKISH)?.time).toMatchObject({
      schedule: { cron: '30 20 * * *' },
    });
    expect(read('毎晩9時半に写真をgdriveにバックアップ', {}, LANGUAGES[3])?.time).toMatchObject({
      schedule: { cron: '30 21 * * *' },
    });
  });

  it('starts a job once by hand, and says that it cannot plan a single day', () => {
    const manual = { cron: null, watch: false, startup: false };
    const once = read('back up my photos to gdrive right now')?.time;
    expect(once).toMatchObject({ schedule: manual });
    expect(once?.problem).toBeUndefined();
    expect(read('back up my photos to gdrive tomorrow')?.time).toMatchObject({
      schedule: manual,
      problem: 'date',
    });
  });

  it('forgives a missing accent and a wrong letter', () => {
    const backup = { goal: 'backup', cloud: { remote: 'gdrive' } };
    expect(read("fotograflarimi gdrive'a yedekle", {}, TURKISH)?.jobs[0]).toMatchObject({
      ...backup,
      localPath: '/home/me/Resimler',
    });
    expect(read('back up my documnets to gdrive')?.jobs[0]).toMatchObject({
      ...backup,
      localPath: '/home/me/Documents',
    });
  });

  it('does not set up what the sentence refuses', () => {
    expect(read("don't back up my videos to gdrive")).toBeNull();
    // As a phone writes it.
    expect(read('don’t back up my videos to gdrive')).toBeNull();
    const wish = read("back up my photos to gdrive, don't copy the raw ones");
    expect(wish?.jobs).toHaveLength(1);
    expect(wish?.gaps).toEqual([{ said: "don't copy the raw ones", reason: 'unknown' }]);
  });

  it('says what cannot be set up from here', () => {
    expect(read('back up my photos to gdrive only on wifi')?.gaps).toMatchObject([
      { reason: 'cannot' },
    ]);
  });

  it('gives each folder the cloud that is named for it', () => {
    expect(read('back up my photos to gdrive and my documents to nas')?.jobs).toMatchObject([
      { localPath: '/home/me/Pictures', cloud: { remote: 'gdrive' } },
      { localPath: '/home/me/Documents', cloud: { remote: 'nas' } },
    ]);
  });

  it('keeps the word for a folder in a cloud, which has to be chosen', () => {
    expect(read('copy photos from gdrive to nas')?.jobs).toMatchObject([
      {
        goal: 'migrate',
        cloud: { remote: 'gdrive', folder: 'photos' },
        target: { remote: 'nas' },
      },
    ]);
  });

  it('backs up to where the job before it copied to', () => {
    const wish = read('first copy everything from gdrive to nas, then back up my documents');
    expect(wish?.jobs).toMatchObject([
      { goal: 'migrate', cloud: { remote: 'gdrive' }, target: { remote: 'nas' } },
      { goal: 'backup', localPath: '/home/me/Documents', cloud: { remote: 'nas' } },
    ]);
  });

  it('reads the other two ways to start', () => {
    expect(
      read('back up my photos to gdrive whenever a file changes')?.time?.schedule
    ).toMatchObject({ cron: null, watch: true });
    expect(read('back up my photos to gdrive at startup')?.time?.schedule).toMatchObject({
      cron: null,
      startup: true,
    });
  });

  it.each([
    ['her cuma 21:30', '30 21 * * 5'],
    ['her cumartesi', '0 18 * * 6'],
    ['her pazartesi sabahı', '0 9 * * 1'],
    ["akşamları saat 9'da", '0 21 * * *'],
    ['öğleden sonra 3', '0 15 * * *'],
    ['2 saatte bir', '0 */2 * * *'],
  ])('reads the time in "%s"', (when, cron) => {
    const wish = read(`belgelerimi gdrive'a ${when} yedekle`, {}, TURKISH);
    expect(wish?.time?.schedule.cron).toBe(cron);
    expect(wish?.jobs).toHaveLength(1);
  });

  it('finds a cloud with an ending on its name', () => {
    for (const text of ["resimlerimi gdrive'a yedekle", 'resimlerimi gdrivea yedekle']) {
      expect(read(text, {}, TURKISH)?.jobs[0].cloud).toEqual({ remote: 'gdrive' });
    }
  });

  it('knows the way between two clouds, and what a copy leaves behind', () => {
    for (const text of [
      'copy everything from gdrive to nas',
      'copy everything to nas from gdrive',
    ]) {
      expect(read(text)?.jobs[0]).toMatchObject({
        goal: 'migrate',
        answers: { keepOld: 'keep' },
        cloud: { remote: 'gdrive' },
        target: { remote: 'nas' },
      });
    }
    // Moving deletes the files of the old cloud, so that is asked.
    expect(read("gdrive'daki her şeyi nas'a taşı", {}, TURKISH)?.jobs[0]).toMatchObject({
      goal: 'migrate',
      answers: {},
      cloud: { remote: 'gdrive' },
      target: { remote: 'nas' },
    });
    expect(read('move everything to nas')?.jobs[0]).toMatchObject({
      cloud: { remote: 'gdrive' },
      target: { remote: 'nas' },
    });
  });

  it('gets the files back from the cloud they are backed up from', () => {
    expect(read('back up from gdrive every evening')?.jobs[0]).toMatchObject({
      goal: 'download',
      cloud: { remote: 'gdrive' },
    });
    expect(read('copy photos from gdrive to my computer')?.jobs[0].goal).toBe('download');
  });

  it('names a cloud that is not there yet by its provider', () => {
    expect(read('back up my photos to onedrive')?.jobs[0].cloud).toEqual({ provider: 'onedrive' });
  });

  it('takes the cloud the user looks at, or the only one, when none is named', () => {
    const text = 'back up my photos every evening';
    expect(read(text)?.jobs[0].cloud).toBeUndefined();
    expect(read(text, { remoteHere: 'nas' })?.jobs[0]).toMatchObject({
      cloud: { remote: 'nas' },
      said: { cloud: undefined },
    });
    expect(read(text, { remotes: [{ name: 'box', type: 'box' }] })?.jobs[0].cloud).toEqual({
      remote: 'box',
    });
  });

  it('reads folders by their name, by a full path and from the home folder', () => {
    const folder = (text: string): string | undefined => read(text)?.jobs[0].localPath;
    expect(folder('back up projects to gdrive')).toBe('/home/me/Projects');
    expect(folder('back up /srv/Data/2026 to gdrive')).toBe('/srv/Data/2026');
    expect(folder('back up ~/Work/a to gdrive')).toBe('/home/me/Work/a');
    expect(folder('back up C:\\Users\\Me to gdrive')).toBe('C:\\Users\\Me');
    // "download" is what to do, although a folder has that name.
    expect(read('download everything from gdrive')?.jobs[0]).toMatchObject({ goal: 'download' });
  });

  it('prefers the camera folder of a phone for photos', () => {
    const home = { path: '/storage/emulated/0', folders: ['DCIM', 'Pictures'] };
    expect(read('back up my photos to gdrive', { home })?.jobs[0].localPath).toBe(
      '/storage/emulated/0/DCIM'
    );
  });

  it('says so when a folder is not there', () => {
    const wish = read('back up my music to gdrive');
    expect(wish?.jobs[0].localPath).toBeUndefined();
    expect(wish?.gaps).toEqual([{ said: 'music', reason: 'noFolder' }]);
  });

  it('never concludes what happens to deleted files, but reads it when it is written', () => {
    const answers = (text: string): object | undefined => read(text)?.jobs[0].answers;
    expect(answers('back up my photos to gdrive')).toEqual({});
    expect(answers('mirror my photos to gdrive')).toEqual({ deleted: 'mirror' });
    expect(answers('back up my photos to gdrive, never delete anything')).toMatchObject({
      deleted: 'keep',
    });
  });

  it.each([
    ['back up only my raw photos to gdrive', 'only my raw photos'],
    ['back up only photos from 2024 to gdrive', 'only photos from 2024'],
    ['back up my documents except tax papers to gdrive', 'except tax papers'],
    ['only back up raw photos to gdrive', 'only back up raw photos'],
  ])('shows the limit it cannot set in "%s"', (text, said) => {
    const wish = read(text);
    expect(wish?.gaps).toEqual([{ said, reason: 'unknown' }]);
    expect(wish?.jobs).toHaveLength(1);
  });

  it('shows such a limit in languages that put it elsewhere', () => {
    const gaps = (text: string, index: number): unknown => read(text, {}, LANGUAGES[index])?.gaps;
    expect(gaps("yalnızca raw fotoğraflarımı gdrive'a yedekle", 7)).toEqual([
      { said: 'yalnızca raw fotoğraflarımı', reason: 'unknown' },
    ]);
    expect(gaps("videolar hariç belgelerimi gdrive'a yedekle", 7)).toEqual([
      { said: 'videolar hariç', reason: 'unknown' },
    ]);
    expect(gaps('RAWの写真だけをgdriveにバックアップ', 3)).toEqual([
      { said: 'RAWの写真だけを', reason: 'unknown' },
    ]);
    expect(gaps('动画除外', 9)).toBeUndefined();
    expect(gaps('把照片备份到gdrive，不包括视频', 9)).toEqual([
      { said: '不包括视频', reason: 'unknown' },
    ]);
  });

  it('finds no limit where the folder says it all', () => {
    expect(read('back up only my photos to gdrive')?.gaps).toEqual([]);
    expect(read("sadece fotoğraflarımı gdrive'a yedekle", {}, TURKISH)?.gaps).toEqual([]);
    expect(read('写真だけをgdriveにバックアップ', {}, LANGUAGES[3])?.gaps).toEqual([]);
  });

  it('says that a folder that is backed up is not moved, and that some things have no time', () => {
    expect(read('move my photos to gdrive')).toMatchObject({
      jobs: [{ goal: 'backup' }],
      gaps: [{ reason: 'stays' }],
    });
    expect(read('open gdrive like a folder every evening')).toMatchObject({
      time: null,
      gaps: [{ said: 'every evening', reason: 'noTime' }],
    });
  });

  it('does not take the name of a folder for a wish', () => {
    expect(
      read('back up my movies to gdrive', { home: { path: '/h', folders: ['Movies'] } })?.jobs
    ).toMatchObject([{ goal: 'backup', localPath: '/h/Movies' }]);
    expect(read('watch my movies from gdrive on tv')?.jobs).toMatchObject([
      { goal: 'share', answers: { device: 'tv' } },
    ]);
  });

  it('makes a workflow of several folders and of several steps', () => {
    expect(read('back up my documents and photos to gdrive')?.jobs).toHaveLength(2);
    const wish = read(
      'first back up projects to nas, then copy photos to onedrive even if one fails, and let me know'
    );
    expect(wish?.jobs).toMatchObject([
      { goal: 'backup', localPath: '/home/me/Projects', cloud: { remote: 'nas' } },
      { goal: 'backup', localPath: '/home/me/Pictures', cloud: { provider: 'onedrive' } },
    ]);
    expect(wish).toMatchObject({ goOn: true, notify: true });
  });

  it('leaves out of a workflow what never ends, and says so', () => {
    const wish = read('first back up my photos to gdrive, then watch my movies on tv');
    expect(wish?.jobs).toMatchObject([{ goal: 'backup' }]);
    expect(wish?.gaps).toEqual([{ said: 'watch my movies on tv', reason: 'alone' }]);
  });

  it('leaves the watcher out of a workflow, which has none', () => {
    expect(read('back up my documents and photos to gdrive whenever a file changes')).toMatchObject(
      { time: null, gaps: [{ reason: 'noTime' }] }
    );
  });

  it('copies to another cloud, also when nobody says which', () => {
    const wish = read('copy everything from gdrive to another cloud');
    expect(wish?.jobs).toMatchObject([
      { goal: 'migrate', answers: { keepOld: 'keep' }, cloud: { remote: 'gdrive' } },
    ]);
    expect(wish?.jobs[0].target).toBeUndefined();
    expect(read('move everything from gdrive to another cloud')?.jobs[0].answers).toEqual({});
  });

  it('checks two clouds or a folder without asking what to check', () => {
    expect(read('compare gdrive with nas')?.jobs[0].answers).toEqual({ explore: 'compareClouds' });
    expect(read('check my photos against gdrive')?.jobs[0].answers).toEqual({ explore: 'compare' });
  });
});

describe('a folder in a cloud', () => {
  const cloudOf = (text: string, changes?: Partial<WishContext>, language = ENGLISH): unknown =>
    read(text, changes, language)?.jobs[0]?.cloud;
  const unknown = (text: string, changes?: Partial<WishContext>): string[] | undefined =>
    read(text, changes)
      ?.gaps.filter(({ reason }) => reason === 'unknown')
      .map(({ said }) => said);

  describe.each(LANGUAGES)('in $lang', language => {
    const example = (remote: string): ReadWish | null =>
      read(
        language.texts.modals.tia.plan.examples['backup'].replace('{{remote}}', remote),
        {},
        language
      );

    it.each([
      ['gdrive/MirrorDst', 'MirrorDst'],
      ['gdrive:Photos/2024', 'Photos/2024'],
      ['"gdrive/My Folder"', 'My Folder'],
      ['gdrive:"My Folder/Old"', 'My Folder/Old'],
    ])('is read from %s, and nothing else changes', (written, path) => {
      const [plain, found] = [example('gdrive'), example(written)];
      const [job] = found?.jobs ?? [];
      expect(job.cloud).toEqual({ remote: 'gdrive', provider: undefined, path });
      expect(job.localPath).toBe(plain?.jobs[0].localPath);
      expect(job.goal).toBe(plain?.jobs[0].goal);
      expect(found?.time?.schedule).toEqual(plain?.time?.schedule);
      expect(found?.gaps).toEqual([]);
    });
  });

  it.each([
    ['mirror /t/Mirror to gdrive/MirrorDst', 'MirrorDst'],
    ['mirror /t/Mirror to gdrive/MirrorDst.', 'MirrorDst'],
    ['mirror /t/Mirror to gdrive:/MirrorDst/', 'MirrorDst'],
    ['mirror /t/Mirror to gdrive/v1.2/a_b-c, every day', 'v1.2/a_b-c'],
    ["mirror /t/Mirror to 'gdrive/Mirror Dst'", 'Mirror Dst'],
    ["mirror /t/Mirror to gdrive/Bob's", "Bob's"],
    ['mirror /t/Mirror to gdrive/Photos(1)', 'Photos(1)'],
    ['mirror /t/Mirror to Google Drive/MirrorDst', 'MirrorDst'],
    ['mirror /t/Mirror to gdrive/gdrive/gdrive', 'gdrive/gdrive'],
    ['mount gdrive/Photos', 'Photos'],
    ['download gdrive/Photos', 'Photos'],
  ])('is read from "%s"', (text, path) => {
    expect(cloudOf(text)).toMatchObject({ remote: 'gdrive', path });
    expect(unknown(text)).toEqual([]);
  });

  it('keeps the name apart from the ending or the particle after it', () => {
    expect(cloudOf("resimlerimi gdrive/Yedek'e yedekle", {}, TURKISH)).toMatchObject({
      path: 'Yedek',
    });
    const [japanese, chinese] = [LANGUAGES[3], LANGUAGES[9]];
    expect(cloudOf('写真をgdrive/Backupにバックアップ', {}, japanese)).toMatchObject({
      path: 'Backup',
    });
    expect(cloudOf('写真をgdrive/写真に保存', {}, japanese)).toMatchObject({ path: '写真' });
    expect(cloudOf('把图片备份到gdrive/Backup', {}, chinese)).toMatchObject({ path: 'Backup' });
  });

  it('is read on both sides of a copy between two clouds', () => {
    const [job] = read('copy gdrive/A to nas/B/C')?.jobs ?? [];
    expect(job).toMatchObject({
      goal: 'migrate',
      cloud: { remote: 'gdrive', path: 'A' },
      target: { remote: 'nas', path: 'B/C' },
    });
  });

  it('goes along to a cloud that has to be added first', () => {
    expect(cloudOf('back up my pictures to onedrive/Backup')).toMatchObject({
      provider: 'onedrive',
      path: 'Backup',
    });
  });

  it('tells the folder a download goes to from the one it comes from', () => {
    const wish = read('download gdrive/Photos to /home/me/Pictures');
    expect(wish?.jobs[0]).toMatchObject({
      localPath: '/home/me/Pictures',
      cloud: { remote: 'gdrive', path: 'Photos' },
    });
    expect(wish?.gaps).toEqual([]);
  });

  it('leaves a folder of this device alone', () => {
    const remotes = [
      { name: 'gdrive', type: 'drive' },
      { name: 'projects', type: 'sftp' },
    ];
    expect(read('back up /mnt/gdrive/Work to gdrive')?.jobs[0]).toMatchObject({
      localPath: '/mnt/gdrive/Work',
      cloud: { remote: 'gdrive' },
    });
    // A cloud with the name of a folder in the home folder.
    expect(read('back up projects/website to gdrive', { remotes })?.jobs[0]).toMatchObject({
      localPath: '/home/me/Projects/website',
      cloud: { remote: 'gdrive' },
    });
    expect(read('back up "/home/me/My Notes" to gdrive')?.jobs[0].localPath).toBe(
      '/home/me/My Notes'
    );
  });

  it('is one of its own for each job that goes there', () => {
    const jobs = read('back up my documents and my pictures to gdrive/Backup')?.jobs;
    expect(jobs?.map(({ cloud }) => cloud?.path)).toEqual(['Backup/Documents', 'Backup/Pictures']);
  });

  it('is said to be left out when it cannot be read', () => {
    expect(unknown('mirror /t/Mirror to gdrive / MirrorDst')).toEqual(['/ MirrorDst']);
    expect(read('mirror /t/Mirror to gdrive / MirrorDst')?.jobs).toHaveLength(1);
    expect(unknown('mirror /t/Mirror to nope/MirrorDst')).toEqual(['nope/MirrorDst']);
    expect(unknown('copy /t/Mirror to gdrive/A and gdrive/B')).toEqual(['gdrive/B']);
  });

  it('is not looked for in other words with such a sign', () => {
    expect(unknown('back up my photos and/or documents to gdrive')).toEqual([]);
    expect(cloudOf('back up to gdrive: my pictures')).toEqual({
      remote: 'gdrive',
      provider: undefined,
    });
  });
});

describe('sentences people write in a hurry', () => {
  it.each([
    ['fotoğraflarımı buluta at', { goal: 'backup', localPath: '/home/me/Resimler' }],
    ['resimlerimi google drivea yolla', { goal: 'backup', cloud: { remote: 'gdrive' } }],
    ['belgelerim iki bilgisayarda da aynı olsun gdrive üzerinden', { goal: 'devices' }],
  ])('reads "%s"', (text, job) => {
    expect(read(text, {}, TURKISH)?.jobs[0]).toMatchObject(job);
  });

  it('reads the same in English', () => {
    expect(read('put my photos in the cloud')?.jobs[0]).toMatchObject({ goal: 'backup' });
    expect(read('keep documents the same on both my laptops with gdrive')?.jobs[0]).toMatchObject({
      goal: 'devices',
      cloud: { remote: 'gdrive' },
    });
  });

  it('copies one cloud to the other when both should be the same, and says so', () => {
    for (const text of ['gdrive ile nas aynı olsun', "gdrive'ı nas ile senkronize et"]) {
      const wish = read(text, {}, TURKISH);
      expect(wish?.jobs[0]).toMatchObject({
        goal: 'migrate',
        answers: { keepOld: 'keep' },
        cloud: { remote: 'gdrive' },
        target: { remote: 'nas' },
      });
      expect(wish?.gaps.map(({ reason }) => reason)).toEqual(['oneWay']);
    }
  });

  it('knows the way between two clouds without a verb', () => {
    expect(read('gdrive to nas every sunday')).toMatchObject({
      jobs: [{ goal: 'migrate', cloud: { remote: 'gdrive' }, target: { remote: 'nas' } }],
      time: { schedule: { cron: '0 18 * * 0' } },
    });
  });

  it('knows an hour without its apostrophe', () => {
    const wish = read('resimlerimi gdrivea yolla her gece 3te', {}, TURKISH);
    expect(wish?.time?.schedule.cron).toBe('0 3 * * *');
  });

  it('never leaves out a cloud or an option without saying so', () => {
    const gaps = (text: string): unknown => read(text, {}, TURKISH)?.gaps;
    expect(gaps('belgelerimi şifreli yedekle')).toMatchObject([{ reason: 'cannot' }]);
  });
});

describe('readSpeed', () => {
  it.each([
    ['limit the speed to 5 MB', '5M'],
    ['speed 2,5 MB/s', '2.5M'],
    ['speed 500k', '500K'],
    ['speed 20 Mbit', '2.5M'],
    ['speed 8 Mbps', '1M'],
    ['speed 8 MBps', '8M'],
  ])('reads "%s"', (text, rate) => {
    expect(readSpeed(text, 'speed')?.rate).toBe(rate);
  });

  it('finds none without a unit, an amount or a word for it', () => {
    for (const text of ['speed 5', 'speed 0 MB', 'speed', 'files over 5 MB']) {
      expect(readSpeed(text, 'speed')).toBeNull();
    }
  });

  it.each(LANGUAGES)('reads the sentence the plan suggests in $lang', ({ texts }) => {
    const { plan, called } = texts.modals.tia;
    const { speed } = plan.gaps;
    expect(readSpeed(speed, called.bandwidth_limit)?.rate).toBe('5M');
  });
});

/** A new time for a job that is there, as people of the languages above write it. */
const CHANGES: readonly string[] = [
  'change backup time to 10pm',
  'cambia la copia de seguridad a las 22',
  "change l'heure de la sauvegarde à 22h",
  'バックアップの時間を22時に変更',
  'mude o backup para às 22h',
  'измени время резервной копии на в 22',
  'zmeň zálohovanie na o 22',
  'yedekleme saatini 22 yap',
  'зміни резервну копію на о 22',
  '把备份改到22点',
  '把備份改到22點',
];

describe('a change of the time', () => {
  it.each(LANGUAGES.map((language, index) => ({ ...language, text: CHANGES[index] })))(
    'is read in $lang',
    ({ text, ...language }) => {
      const wish = read(text, {}, language);
      expect(wish?.jobs[0].goal).toBe('backup');
      expect(wish?.time?.schedule.cron).toBe('0 22 * * *');
      const words = language.texts.modals.tia.words as WishContext['words'];
      expect(countMentions(text, words.change)).toBeGreaterThan(0);
    }
  );

  it.each([
    ['at 10pm', '0 18 * * 1-5', '0 22 * * 1-5'],
    ['on sundays', '30 9 * * *', '30 9 * * 0'],
    ['on sundays at 7', '30 9 * * *', '0 7 * * 0'],
    ['every 2 hours', '30 9 * * *', '0 */2 * * *'],
    ['at 10pm', '*/15 * * * *', '0 22 * * *'],
    ['at 10pm', null, '0 22 * * *'],
  ])('"%s" turns %s into %s', (when, before, after) => {
    const time = read(`back up my photos to gdrive ${when}`)?.time;
    expect(time && changedCron(before, time)).toBe(after);
  });
});

/** Only the PDF files of my documents, as people of the languages above write it. */
const ONLY_PDF: readonly string[] = [
  'back up my documents to gdrive, only pdf files',
  'copia mis documentos a gdrive, solo archivos pdf',
  'sauvegarde mes documents vers gdrive, seulement les fichiers pdf',
  '書類をgdriveにバックアップ、pdfファイルだけ',
  'copie meus documentos para gdrive, somente arquivos pdf',
  'скопируй документы в gdrive, только файлы pdf',
  'zálohuj dokumenty do gdrive, iba súbory pdf',
  "belgelerimi gdrive'a yedekle, sadece pdf dosyaları",
  'скопіюй документи в gdrive, лише файли pdf',
  '把文档备份到gdrive，只pdf文件',
  '把文件備份到gdrive，只pdf檔案',
];

describe('kinds of files', () => {
  const files = (text: string, language = ENGLISH): unknown =>
    read(text, {}, language)?.jobs[0].files;

  it.each(LANGUAGES.map((language, index) => ({ ...language, text: ONLY_PDF[index] })))(
    'are read in $lang',
    ({ text, ...language }) => {
      const wish = read(text, {}, language);
      expect(wish?.jobs[0].files).toEqual({ mode: 'only', types: ['pdf'] });
      expect(wish?.gaps).toEqual([]);
    }
  );

  it.each([
    ['back up my documents to gdrive but only pdf and docx files', 'only', ['pdf', 'docx']],
    ['back up my documents to gdrive except mp4', 'except', ['mp4']],
    ['back up my pictures to gdrive, only jpg', 'only', ['jpg', 'jpeg']],
    ['back up the PDFs in my documents to gdrive', 'only', ['pdf']],
    ['back up only *.pdf from my documents to gdrive', 'only', ['pdf']],
  ])('are read from "%s"', (text, mode, types) => {
    expect(files(text)).toEqual({ mode, types });
    expect(read(text)?.gaps).toEqual([]);
  });

  it('are read with Turkish endings', () => {
    expect(files("belgelerimi gdrive'a yedekle sadece pdf olanları", TURKISH)).toEqual({
      mode: 'only',
      types: ['pdf'],
    });
  });

  it('are no filter when the limit says more, or the words are a path', () => {
    const wish = read('back up my documents to gdrive, only pdf files from 2024');
    expect(wish?.jobs[0].files).toBeUndefined();
    expect(wish?.gaps).toMatchObject([{ reason: 'unknown' }]);
    expect(files('back up /srv/pdf to gdrive')).toBeUndefined();
    expect(files('back up /srv/a.pdf to gdrive')).toBeUndefined();
  });

  it('cannot be set for a two-way copy', () => {
    const wish = read('sync my documents with gdrive, only pdf files');
    expect(wish?.jobs[0].files).toBeUndefined();
    expect(wish?.gaps).toMatchObject([{ said: 'pdf', reason: 'cannot' }]);
  });
});
