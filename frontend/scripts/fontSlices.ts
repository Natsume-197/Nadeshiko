import subsetFont from 'subset-font';

/**
 * Cuts a font into small files, so that a browser only loads the ones with the characters it has to draw. A whole
 * Japanese font weighs 5 to 8 MB; a card needs about ten slices of 20 KB, the same few most of the time.
 */

/** The 1,000 kanji our subtitles use the most, in order: 95% of all those they have. */
const COMMON_KANJI = [
  '人何私言分前大今日見一俺思気出行間本手死時君来子殺生事者話月神上入中自会僕知合全持目方後最当聞女田名',
  '高力考野理部違学取夜誰待動対心新金物先悪海口度所勝丈夫場意変使明好感通相食無付書決買楽早帰母教家然々',
  '回年二長確実体戦用仕砂世多連張外結絶引捜顔初売彼警面別査下信性要同近不伝良作切商少父必様藤込犯次校察',
  '立以味正番報的直解着終界春地情竜関道可緒雄強成罪男白真命戻代屋返能覚喜愛件崎止定発親頑負組寝頼始第乗',
  '友現太落調捕願向記嫌達得遊怖我身電安流急証逃残元受空選内疑業特店機約追利原束指画草小呼在局続皆他探過',
  '失完応火状化接美山起足頭奴開息放議車夢普渡配法芽鈴咲馬問声数文姉段瞳想松由町置風助送隠十危国存消表歌',
  '飲値断社色裁触認係欲祭予備員映枚許遠倒怒抜矢重東集昨朝器客監突題弥酒魔万休格告郎音礼限主石視遅魅優単',
  '幸撃険仲夏娘笑弾態払毛貴飛保協恋旅果輩離談三習説京服期構練鉄加望演谷銀難念沢葉任写平忘族裏供像円役毎',
  '若逆曲木活深皮頃奈常打有聴臓進点兄士守尾座申運刑半憶模素週除勢官試走辞邪鹿麻室歩天拠渋絡育験困恐準疲',
  '紬義誘読貨退青黄反台壊容河況痛線腹苦似余勉北姿師押推清熱示交偽宿振掛敵浮痺盗禁答鉱久島差巻操晶質軍量',
  '働撮案権虹訳寄戸描料泣百絵計黙例制割川未満降傷居惑抱故氏祐程経超務末産破軽因届怪捨支敗歳紙転速修号増',
  '密派荷謝迷飯判寿攻水求注片詞際亡儲処品契広狼盛稼簡井土徒技星暴独病装語途隊南奏替極異緊詳都丸借妹嬢形',
  '繋船越酔闘五住個側削塩害帯折暗減端興茶識避震了位価冷囲園昔路功携敷溝牲犠狙襲閉介冗周婚弁悠裕両争公刻',
  '勘妊御慢拾救検玉艦街与共収司市材瞬継詩諦階静駆低僧幼悩村犬秒秘策脱術設責辺阪千否四妙封工弱恥晴暇暮武',
  '益細耐観載駄企効参呂奪導巨復援損散温滅焦猫等精赤適録防飼首午去夕屈志扱横歴済焼環眠移腕芦銃院鬼光免具',
  '再刺圧悔慣晩羊論護跡非並互仮労嶋式抑曜燃登職血補豪貸賢陰雑額騒驚黒偶吹娠展底承拳整景根泊漫王背胸舞西',
  '費頂令卒古史和布忙爆甘種納紹財迎麦倍凄劉図堂壁寂崩庁影従拝提昼条比獄章般褒討資魚乱坂奥尻投授握椅樹橘',
  '毒治洗源激照症積穴縁羽茜被詰踏迫隣占履己席才抗揺改杯橋潜爺狩給肩象輝遣預乳依庫悟悲戒換揮更札染森珍璧',
  '祝純薄薬謎貧陽鳥候剣勇厳嘘団固坊嬉宅宣属帳棒泉波狂短秀箱節花荒萌角賭酬雷響領伊便儀兵包区各噂基宮左希',
  '延建拶挨斬筋系績耳肉致蒼距遥釘釣乾伏偉壺奇姫字射尽巡憑担挙掃渉港算管総缶肝脅脳誤課躍遭遺郷随隙障雰露',
].join('');
const COMMON_SLICE = 100;
const RARE_SLICE = 250;

/** Every character a font can draw, from the table that says which glyph each one has. */
function charactersOf(font: Uint8Array): number[] {
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
  const tables = Array.from({ length: view.getUint16(4) }, (_, index) => 12 + index * 16);
  const entry = tables.find((at) => view.getUint32(at) === 0x636d6170); // 'cmap'
  if (entry === undefined) throw new Error('This file is not a font');
  const cmap = view.getUint32(entry + 8);
  const maps = Array.from(
    { length: view.getUint16(cmap + 2) },
    (_, index) => cmap + view.getUint32(cmap + 8 + index * 8),
  );
  const full = maps.find((at) => view.getUint16(at) === 12);
  if (full === undefined) throw new Error('This font has no full list of characters');
  const characters: number[] = [];
  for (let group = 0; group < view.getUint32(full + 12); group += 1) {
    const at = full + 16 + group * 12;
    for (let code = view.getUint32(at); code <= view.getUint32(at + 4); code += 1) characters.push(code);
  }
  return characters;
}

const inGroups = (characters: readonly number[], size: number): number[][] =>
  Array.from({ length: Math.ceil(characters.length / size) }, (_, index) =>
    characters.slice(index * size, (index + 1) * size),
  );

const LETTERS = /[\u0020-\u00ff\u2010-\u2026\u3000-\u30ff\uff00-\uffef]/;

/** What goes in each file: letters, kana and signs first, then the common kanji, then everything else. */
export function sliceCharacters(characters: readonly number[]): number[][] {
  const left = new Set(characters);
  const take = (wanted: Iterable<number>) => [...wanted].filter((code) => left.delete(code));
  const letters = take(characters.filter((code) => LETTERS.test(String.fromCodePoint(code))));
  const common = take([...COMMON_KANJI].map((kanji) => kanji.codePointAt(0) as number));
  return [letters, ...inGroups(common, COMMON_SLICE), ...inGroups([...left], RARE_SLICE)].filter(
    (slice) => slice.length > 0,
  );
}

/** `U+3041-3096,U+4EBA`: how a style sheet names these characters. */
export function unicodeRange(characters: readonly number[]): string {
  const ranges: Array<[number, number]> = [];
  for (const code of [...characters].sort((a, b) => a - b)) {
    const last = ranges.at(-1);
    if (last && code === last[1] + 1) last[1] = code;
    else ranges.push([code, code]);
  }
  const hex = (code: number) => code.toString(16).toUpperCase();
  return ranges.map(([from, to]) => (from === to ? `U+${hex(from)}` : `U+${hex(from)}-${hex(to)}`)).join(',');
}

/** The slices of a font and the rules that load them. `path` is where the files go, seen from the style sheet. */
export async function sliceFont(
  family: string,
  font: Uint8Array,
  path: string,
): Promise<{ css: string; files: Map<string, Uint8Array> }> {
  const files = new Map<string, Uint8Array>();
  let css = '';
  for (const [index, characters] of sliceCharacters(charactersOf(font)).entries()) {
    const file = `${path}${family}-${index}.woff2`;
    // Without the other shapes of each letter (vertical, narrow…), which no card asks for and weigh four times as much.
    // With the names 13 and 14, its license: a font has to carry it, whole or cut.
    const slice = await subsetFont(Buffer.from(font), String.fromCodePoint(...characters), {
      targetFormat: 'woff2',
      noLayoutClosure: true,
      preserveNameIds: [13, 14],
    });
    files.set(file, slice);
    css += `@font-face{font-family:${family};src:url("${file}") format("woff2");unicode-range:${unicodeRange(characters)}}\n`;
  }
  return { css, files };
}
