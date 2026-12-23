import { describe, expect, it } from 'vitest';
import type { SlimToken } from '@app/models/Segment';
import { loadGrammarPoints } from '@app/services/grammar/loadPoints';
import { compileGrammarRules } from '@app/services/grammar/matcher';

const matcher = compileGrammarRules(loadGrammarPoints());

function token(s: string, pt = 'noun', d = s, ...labels: string[]): SlimToken {
  return {
    s,
    d,
    pt,
    b: 0,
    e: s.length,
    p: '',
    r: '',
    kind: labels.length ? 'inflected' : pt === 'exp' ? 'expression' : 'word',
    ...(labels.length && { inflection: { base: d, labels } }),
  };
}

const verb = (s: string, d = s, ...labels: string[]) => token(s, 'verb', d, ...labels);
const exp = (s: string) => token(s, 'exp');
const prt = (s: string) => token(s, 'prt');
const da = token('だ', 'aux');
const koto = token('こと');
const mono = token('もの');
const place = token('ところ');
const past = verb('帰った', '帰る', 'past');
const negative = verb('買えない', '買う', 'negative');
const say = verb('言って', '言う', 'te-form');
const permission = [prt('も'), token('いい', 'adj')];
const conditional = token('なら', 'aux', 'だ');

// Each row contrasts the intended construction with a similar surface from the precision audit.
const cases: [string, SlimToken[], SlimToken[]][] = [
  ['temo', [token('雨'), exp('でも')], [token('最低'), exp('でも'), token('週')]],
  ['temo', [token('一人'), exp('でも')], [token('いくら'), exp('でも')]],
  ['temo', [verb('行く'), exp('にしても')], [token('普通'), exp('にしても'), verb('かまわない', 'かまう')]],
  ['ba', [verb('あれば', 'ある', 'provisional (〜ば)')], [verb('うりゃ', 'うる', 'conditional contraction (〜ゃ)')]],
  [
    'ba',
    [verb('解明しなければ', '解明する', 'provisional (〜ば)')],
    [verb('しなきゃ', 'する', 'conditional contraction (〜ゃ)')],
  ],
  ['temo', [say, prt('も'), verb('分からない')], [say, prt('も'), exp('いいぞ')]],
  [
    'ba',
    [verb('行けば', '行く', 'provisional (〜ば)'), verb('分かる')],
    [verb('行けば', '行く', 'provisional (〜ば)'), exp('いいって')],
  ],
  ['koto-da', [token('仕事'), prt('を'), verb('探す'), koto, da], [token('仕事'), prt('は'), verb('探す'), koto, da]],
  ['koto-da', [token('勉強しとく', 'noun', '勉強する', 'suru'), koto, da], [verb('困ったら'), koto, da]],
  ['koto-da', [verb('決める'), koto, da, prt('な')], [prt('が'), verb('決める'), koto, da]],
  ['temo', [exp('いつまで経っても'), verb('来ない')], [token('教室'), exp('でも'), verb('遊ぶ')]],
  ['temo', [exp('なかった'), exp('としても')], [token('お茶'), exp('でも'), verb('飲む')]],
  ['temo', [exp('といっても'), verb('困る')], [exp('と言っても'), token('いい', 'adj')]],
  ['temo', [say, prt('もー')], [say, prt('も'), token('問題'), token('なし')]],
  ['temo', [prt('が'), token('死んでも', 'adv')], [prt('が'), token('死んでも', 'adv'), token('いい', 'adj')]],
  ['temo', [say, exp('でも')], [exp('と言っても'), token('過言')]],
  ['koto-da', [exp('とは'), negative, koto, da], [token('自由'), exp('とは'), verb('選ぶ'), koto, da]],
  ['koto-da', [prt('か'), verb('決める'), koto, da], [verb('決める'), koto, da]],
  [
    'koto-da',
    [token('甘く見ない', 'exp', '甘く見る', 'negative'), koto, da],
    [verb('いけない', '行ける', 'negative'), koto, da],
  ],
  // A definition requires a topic, not merely the presence of the noun.
  ['koto-da', [token('夢'), prt('を'), verb('持つ'), koto, da], [token('夢'), prt('は'), verb('勝つ'), koto, da]],
  [
    'koto-da',
    [exp('大事にする'), koto, da],
    [token('目的'), prt('は'), token('問題'), prt('を'), verb('解く'), koto, da],
  ],
  [
    'koto-da',
    [token('契約'), prt('は'), { ...token('。'), kind: 'symbol' }, verb('休む'), koto, da],
    [token('契約'), prt('は'), verb('送る'), koto, da],
  ],
  ['temo', [past, exp('として'), prt('も')], [token('教師'), exp('として'), prt('も')]],
  ['temo', [da, exp('としても')], [verb('行こう', '行く', 'volitional'), exp('として'), prt('も')]],
  ['temo', [exp('なくても'), verb('進む')], [exp('なくても'), token('いい', 'adj')]],
  ['temo', [verb('信じてて', '信じる'), prt('も')], [exp('とは'), say, prt('も')]],
  ['temo', [token('雨'), exp('でも'), verb('行く')], [token('飯'), exp('でも'), verb('食う'), prt('か')]],
  [
    'temo',
    [token('多くて', 'adj', '多い', 'te-form'), prt('も'), verb('困る')],
    [token('多くて', 'adj', '多い', 'te-form'), prt('も'), token('2人')],
  ],
  ['ba', [exp('とすれば')], [verb('行かなきゃ', '行く', 'conditional contraction (〜ゃ)')]],
  [
    'ba',
    [verb('行かなきゃ', '行く', 'conditional contraction (〜ゃ)'), verb('困る')],
    [verb('行かなきゃ', '行く', 'conditional contraction (〜ゃ)'), verb('なんねー', 'なる')],
  ],
  ['ba', [prt('と'), verb('思えば', '思う', 'provisional (〜ば)')], [verb('思えば', '思う', 'provisional (〜ば)')]],
  [
    'ba',
    [token('どこ', 'pron'), prt('を'), verb('探せば', '探す', 'provisional (〜ば)'), { ...token('?'), kind: 'symbol' }],
    [verb('試せば', '試す', 'provisional (〜ば)'), { ...token('?'), kind: 'symbol' }],
  ],
  ['ba', [verb('やって行けば', 'やる')], [verb('やめてってば', 'やめる')]],
  [
    'ba',
    [prt('さえ'), verb('いなければ', 'いる', 'provisional (〜ば)')],
    [verb('行かなきゃ', '行く', 'conditional contraction (〜ゃ)'), token('だ', 'aux')],
  ],
  // Local corpus: する verbs can keep noun POS, and compounds can be single expressions.
  ['koto-kara', [token('以上'), prt('の'), koto, prt('から')], [token('彼'), prt('の'), koto, prt('から')]],
  ['koto-kara', [token('この', 'det'), koto, prt('から')], [token('小さな', 'det'), koto, prt('から')]],
  [
    'koto-kara',
    [token('投函されている', 'noun', '投函', 'progressive', 'passive'), koto, prt('から')],
    [token('相談した', 'noun', '相談', 'past'), koto, prt('から'), verb('始まる')],
  ],
  ['koto-kara', [exp('言い出した'), koto, prt('から')], [verb('知る'), koto, prt('から'), prt('か')]],
  [
    'koto-ni-naru',
    [token('手術する', 'noun', '手術', 'suru'), exp('ことになった')],
    [token('大変な', 'adj'), exp('ことになった')],
  ],
  ['koto-ni-naru', [exp('遊びに来る'), koto, prt('に'), verb('なる')], [exp('取り返しがつかない'), exp('ことになる')]],
  [
    'koto-ni-naru',
    [verb('持って', '持つ', 'te-form'), token('いいこと', 'adj'), prt('に'), verb('なった', 'なる')],
    [token('いいこと', 'adj'), prt('に'), verb('なった', 'なる')],
  ],
  [
    'koto-ni-naru',
    [verb('売って', '売る', 'te-form'), prt('も'), token('いいこと', 'adj'), prt('に'), verb('なる')],
    [token('何'), prt('も'), token('いいこと', 'adj'), prt('に'), verb('なる')],
  ],
  ['mono-mon', [negative, token('もん')], [verb('食べる'), token('もん'), prt('が')]],
  [
    'mono-mon',
    [verb('言われた', '言う', 'past', 'passive'), token('もん'), { ...token('!'), kind: 'symbol' }],
    [past, token('もん'), da],
  ],
  [
    'mono-mon',
    [token('感謝してた', 'noun', '感謝', 'past', 'progressive'), token('もん')],
    [token('大した', 'det'), token('もん'), da],
  ],
  ['mono-mon', [exp('んだ'), token('もん'), prt('よ')], [verb('慣れた', '慣れる', 'past'), token('もん'), prt('よ')]],
  ['ta-tokoro-da', [past, place], [past, place, prt('に')]],
  ['ta-tokoro-da', [past, place, prt('よ')], [past, place, prt('から')]],
  [
    'wake-da',
    [verb('違う'), token('わけ'), token('で', 'aux', 'だ')],
    [verb('いう'), token('わけ'), token('で', 'aux', 'だ')],
  ],
  ['wake-da', [exp('というわけ'), token('です', 'aux')], [exp('というわけ'), exp('ではなく')]],
  ['wake-da', [token('わけ'), da], [token('わけ'), token('で', 'aux', 'だ'), prt('は'), token('ない', 'adj')]],
  ['koto-da', [token('理解する', 'noun', '理解', 'suru'), koto, token('です', 'aux')], [verb('分かる'), koto, da]],
  ['koto-da', [verb('聞く'), koto, da], [verb('言いたい', '言う', 'desiderative'), koto, da]],
  [
    'ba',
    [token('協力する', 'noun', '協力', 'suru'), prt('と'), verb('いえば', 'いう', 'provisional (〜ば)')],
    [token('東京'), prt('と'), verb('いえば', 'いう', 'provisional (〜ば)')],
  ],
  [
    'ba',
    [verb('行けば', '行く', 'provisional (〜ば)')],
    [token('そういえば', 'adv', 'そういう', 'provisional (〜ば)')],
  ],
  [
    'ba',
    [verb('行かなければ', '行く', 'provisional (〜ば)'), verb('困る')],
    [verb('行かなければ', '行く', 'provisional (〜ば)'), verb('なりません', 'なる')],
  ],
  ['temo', [token('無事', 'adj'), exp('でも')], [token('今'), exp('でも')]],
  ['temo', [verb('稼い', '稼ぐ'), exp('でも')], [token('映画'), exp('でも'), verb('見よう', '見る', 'volitional')]],
  ['temo', [say, prt('も'), verb('届かない')], [say, prt('も'), token('ない', 'adj')]],
  [
    'temo',
    [verb('捕まり', '捕まる', 'continuative'), exp('でも'), verb('すれば', 'する', 'provisional (〜ば)')],
    [token('散歩'), exp('でも'), verb('する')],
  ],
  ['temo', [token('雨'), prt('でも')], [token('お茶'), prt('でも'), token('どう', 'adv')]],
  ['temo', [past, exp('としても')], [past, token('でも', 'conj')]],
  ['ta-koto-ga-aru', [past, exp('ことがある')], [verb('やり残した'), exp('ことがある')]],
  ['ta-koto-ga-aru', [verb('気付いた'), exp('ことがない')], [verb('気付いた'), exp('ことがある')]],
  [
    'ta-koto-ga-aru',
    [verb('思いついた'), koto, prt('が'), token('ない')],
    [verb('思いついた'), koto, prt('が'), verb('ある')],
  ],
  [
    'nu-classical',
    [verb('知ら', '知る'), token('ぬ', 'aux')],
    [verb('去り', '去る', 'continuative'), token('ぬ', 'aux')],
  ],
  ['ni-shitemo', [verb('行く'), exp('としても')], [verb('行こう', '行く', 'volitional'), exp('としても')]],
  ['ni-shitemo', [token('学生'), exp('にしても')], [token('代表'), exp('としても')]],
  ['koto-da', [verb('言わない', '言う', 'negative'), koto, da], [past, koto, da]],
  ['koto-ga-aru-sometimes', [token('時々', 'adv'), verb('話す'), exp('ことがある')], [verb('話す'), exp('ことがある')]],
  [
    'koto-ga-aru-sometimes',
    [token('たまに', 'adv'), verb('話す'), koto, prt('が'), verb('ある')],
    [verb('謝る'), koto, prt('が'), verb('ある')],
  ],
  ['te-mo-ii', [exp('言ってもいい')], [prt('と'), exp('言ってもいい')]],
  ['ta-tokoro-da', [verb('言った', '言う', 'past'), place, da], [prt('と'), verb('いった', 'いう', 'past'), place, da]],
  [
    'koto-ni-naru',
    [verb('行く'), koto, prt('に'), verb('なる')],
    [token('あんな', 'det'), koto, prt('に'), verb('なる')],
  ],
  ['soreni', [token('それ', 'pron'), prt('に'), verb('疲れた')], [token('それ', 'pron'), prt('に'), verb('関する')]],
  ['koto-da', [verb('寝る'), koto, da], [past, koto, da, prt('し')]],
  ['koto-da', [negative, koto, da], [verb('行く'), koto, da, prt('し')]],
  ['koto-da', [verb('休む'), koto, da], [verb('行く'), koto, token('なら', 'aux', 'だ')]],
  ['koto-kara', [past, koto, prt('から')], [verb('知る'), koto, prt('から'), verb('始めた', '始める')]],
  ['bakari-ni', [past, exp('ばかりに')], [token('理屈'), exp('ばかりに')]],
  ['bakari-ni', [past, prt('ばかり'), prt('に')], [token('殿下'), prt('ばかり'), prt('に')]],
  ['koto-ga-aru-sometimes', [verb('遅れる'), exp('ことがある')], [verb('謝る'), exp('ことがある')]],
  [
    'koto-ga-aru-sometimes',
    [verb('話す'), koto, prt('も'), verb('ある')],
    [verb('話す'), koto, prt('が'), verb('ある')],
  ],
  ['mono-mon', [prt('もん')], [token('こんな', 'det'), token('もん')]],
  ['tokoro-de', [exp('ところで')], [token('こんな', 'det'), exp('ところで')]],
  ['tokoro-ga', [exp('ところが')], [token('そういう', 'det'), exp('ところが')]],
  ['tokoro-ga', [place, prt('が')], [token('どんな', 'det'), place, prt('が')]],
  ['soreni', [exp('それに'), verb('疲れた')], [exp('それに'), verb('比べて', '比べる')]],
  ['te-mo-ii', [say, ...permission], [prt('と'), say, ...permission]],
  ['te-mo-ii', [exp('行ってもいい')], [exp('と言ってもいい')]],
  ['koto-ni-naru', [verb('行く'), exp('ことになった')], [token('えらい', 'adj'), exp('ことになった')]],
  ['koto-wa-nai', [verb('急ぐ'), exp('ことはない')], [negative, exp('ことはない')]],
  ['koto-wa-nai', [verb('急ぐ'), koto, prt('は'), token('ない')], [negative, koto, prt('は'), token('ない')]],
  ['ta-tokoro-da', [past, place, da], [past, place, prt('で')]],
  ['mono-nara', [verb('できる'), mono, conditional], [token('赤い', 'adj'), mono, conditional]],
  ['temo', [say, prt('も'), verb('無駄')], [say, prt('も'), token('よろしい', 'adj')]],
  ['ba', [verb('言えば', '言う', 'provisional (〜ば)')], [prt('と'), verb('言えば', '言う', 'provisional (〜ば)')]],
  ['ni-tsuite', [exp('について'), verb('話す')], [exp('について'), verb('くる')]],
  ['to-shite', [token('先生'), exp('として')], [token('ちゃん'), exp('として')]],
  ['toka', [token('魚'), prt('とか')], [token('なん'), prt('とか')]],
  ['naito', [negative, prt('と')], [negative, prt('と'), verb('見える')]],
  ['mono-da', [verb('学ぶ'), mono, da], [verb('基づく'), mono, da]],
  ['teki', [token('基本的')], [token('多目的')]],
  ['ta-bakari', [past, prt('ばかり')], [past, prt('ばかり'), prt('に')]],
  ['wake-da', [exp('というわけ'), da], [exp('というわけ'), prt('じゃ')]],
  ['ni-yotte', [prt('に'), verb('よって', 'よる')], [prt('に'), verb('よれば', 'よる')]],
  ['node', [verb('行く'), prt('ので')], [verb('行く'), prt('ので'), prt('さえ')]],
  ['ni-totte', [exp('にとって'), token('大事')], [exp('にとって'), verb('もらう')]],
  ['you-ni-naru', [verb('行く'), exp('ようになる')], [prt('の'), exp('ようになる')]],
  [
    'te-iru-tokoro-da',
    [verb('見ている', '見る', 'progressive'), place, da],
    [verb('見ている', '見る', 'progressive'), place, prt('が')],
  ],
  ['mono-no', [past, exp('ものの')], [exp('ものの'), token('ため')]],
  [
    'naide',
    [verb('行かないで', '行く', 'negative (〜ないで)')],
    [verb('行かないで', '行く', 'negative (〜ないで)'), prt('は')],
  ],
  ['sorede', [exp('それで'), verb('帰った')], [exp('それで'), verb('済む')]],
];

function matches(slug: string, tokens: SlimToken[]) {
  let offset = 0;
  return matcher
    .match(tokens.map((t) => ({ ...t, b: offset, e: (offset += t.s.length) })))
    .some((m) => m.slug === slug);
}

describe('grammar precision', () => {
  it.each(cases)('%s distinguishes lookalikes (#%#)', (slug, positive, negative) => {
    expect(matches(slug, positive)).toBe(true);
    expect(matches(slug, negative)).toBe(false);
  });
});

// Round 6 precision changes. Tokens are copied from prod sentences (reading included, which the
// potential rule reads). Each row: the use the point teaches, and the lookalike the change removes.
type Spec = [string, string?, string?, string?, string[]?, string?];
function rt(...specs: Spec[]): SlimToken[] {
  return specs.map(([s, d = s, pt = 'noun', kind = 'word', labels, r = '']) => ({
    s,
    d,
    r,
    b: 0,
    e: s.length,
    p: '',
    pt,
    kind,
    ...(labels && { inflection: { labels, base: d } }),
  }));
}
const V = 'verb';
const N = 'noun';
const P = 'prt';
const X = 'exp';
const INF = 'inflected';

const round6: [string, SlimToken[], SlimToken[]][] = [
  // potential: progressive 〜られている is passive; 〜ていられる / 〜てられる stay potential.
  [
    'potential',
    rt(['笑っていられる', '笑う', V, INF, ['potential / passive', 'progressive'], 'ワラッテイラレル']),
    rt(['進められている', '進める', V, INF, ['potential / passive', 'progressive'], 'ススメラレテイル']),
  ],
  [
    'potential',
    rt(['やってられる', 'やる', V, INF, ['potential / passive', 'progressive'], 'ヤッテラレル'], ['か', 'か', P]),
    rt(['捨てられている', '捨てる', V, INF, ['potential / passive', 'progressive'], 'ステラレテイル']),
  ],
  // causative-passive: negative させられない is the potential of the causative.
  [
    'causative-passive',
    rt(['食べさせられた', '食べる', V, INF, ['past', 'passive', 'causative'], 'タベサセラレタ']),
    rt([
      'ヤケドさせられない',
      'ヤケド',
      N,
      INF,
      ['negative', 'potential / passive', 'causative'],
      'ヤケドサセラレナイ',
    ]),
  ],
  // demo: stammered でもでも.
  [
    'demo',
    rt(['何か', '何か', N], ['冷たい', '冷たい', 'adj'], ['物'], ['でも', 'でも', X]),
    rt(['でも', 'でも', X], ['でも', 'でも', X]),
  ],
  // kansai-ya: やろ is だろう, not the copula や.
  [
    'kansai-ya',
    rt(['ええ', 'ええ', 'adj'], ['やで', 'や', 'aux', 'function']),
    rt(['分かる', '分かる', V], ['やろ', 'や', 'aux', 'function', ['volitional'], 'ヤロ']),
  ],
  // n-slang: dictionary form + explanatory ん, and the name くくるさん.
  [
    'n-slang',
    rt(['分からん', '分かる', V, INF, ['negative (〜ん)'], 'ワカラン']),
    rt(['必ず', '必ず', 'adv'], ['勝つん', '勝つ', V, INF, ['negative (〜ん)'], 'カツン'], ['だろ']),
  ],
  [
    'n-slang',
    rt(['許さん', '許す', V, INF, ['negative (〜ん)'], 'ユルサン']),
    rt(['くくるさん', 'くくる', V, INF, ['negative (〜ん)'], 'ククルサン'], ['に', 'に', P]),
  ],
  // naito: quotative と before 決める / ばかりに / も限らない.
  [
    'naito',
    rt(['急いで', '急ぐ', V, INF, ['te-form']], ['出ない', '出る', V, INF, ['negative']], ['と', 'と', P]),
    rt(
      ['引退', '引退', N],
      ['を', 'を', P],
      ['しない', 'する', V, INF, ['negative']],
      ['と', 'と', P],
      ['決めた', '決める', V, INF, ['past']],
    ),
  ],
  [
    'naito',
    rt(['早く', '早い', 'adj'], ['しない', 'する', V, INF, ['negative']], ['と', 'と', P]),
    rt(['止まんない', '止まる', V, INF, ['negative', 'n-slang']], ['と', 'と', P], ['ばかりに', 'ばかりに', X]),
  ],
  [
    'naito',
    rt(['行かない', '行く', V, INF, ['negative']], ['と', 'と', P]),
    rt(
      ['来ない', '来る', V, INF, ['negative']],
      ['と', 'と', P],
      ['も', 'も', P],
      ['限らない', '限る', V, INF, ['negative']],
    ),
  ],
  // nakute: Kansai あかんで.
  [
    'nakute',
    rt(['慣れなくて', '慣れる', V, INF, ['te-form', 'negative'], 'ナレナクテ']),
    rt(['あかんで', 'あく', V, INF, ['te-form', 'negative (〜ん)'], 'アカンデ']),
  ],
  // neba-naranai: cat-speech にゃ; dialect 思わにゃ stays.
  [
    'neba-naranai',
    rt(['思わにゃ', '思う', V, INF, ['negative conditional (〜ねば)'], 'オモワニャ']),
    rt(['金'], ['ないにゃ', 'ない', 'adj', INF, ['negative conditional (〜ねば)'], 'ナイニャ']),
  ],
  // nu-classical: character speech だぬ / 柔いぬ.
  [
    'nu-classical',
    rt(['見せぬ', '見せる', V, INF, ['negative (〜ぬ)'], 'ミセヌ']),
    rt(['だぬ', 'だ', 'aux', 'function', ['negative (〜ぬ)'], 'ダヌ']),
  ],
  // passive: どうかされたのですか.
  [
    'passive',
    rt(['先生'], ['に', 'に', P], ['呼ばれた', '呼ぶ', V, INF, ['past', 'passive'], 'ヨバレタ']),
    rt(
      ['どう', 'どう', 'adv'],
      ['か', 'か', P],
      ['された', 'する', V, INF, ['past', 'passive'], 'サレタ'],
      ['の', 'の', P],
    ),
  ],
  // sou-da-hearsay: かないそう is かなう + そう (looks like).
  [
    'sou-da-hearsay',
    rt(['あった', 'ある', V, INF, ['past']], ['そう', 'そう', 'aux'], ['だ', 'だ', 'aux']),
    rt(
      ['早く', '早い', 'adj'],
      ['かないそう', 'かなう', V, INF, ['looks like (〜そう)'], 'カナイソウ'],
      ['だ', 'だ', 'aux'],
    ),
  ],
  // sou-da-looks: くそー mis-tagged.
  [
    'sou-da-looks',
    rt(['寝られそう', '寝る', V, INF, ['looks like (〜そう)'], 'ネラレソウ'], ['だ', 'だ', 'aux']),
    rt(['くそー', 'くる', V, INF, ['looks like (〜そう)'], 'クソー']),
  ],
  // ta-mono-da: literal 〜たものだ with が in the clause; もの after いた / あった stays.
  [
    'ta-mono-da',
    rt(['あった', 'ある', V, INF, ['past']], ['もの'], ['だ', 'だ', 'aux'], ['な', 'な', 'aux']),
    rt(
      ['この', 'この', 'det'],
      ['遺書'],
      ['は', 'は', P],
      ['あんた', 'あんた', 'pron'],
      ['が', 'が', P],
      ['書いた', '書く', V, INF, ['past']],
      ['もの'],
      ['だ', 'だ', 'aux'],
    ),
  ],
  // ta-tokoro-da: place 所; ところだから recovered.
  [
    'ta-tokoro-da',
    rt(['着いた', '着く', V, INF, ['past']], ['ところ'], ['だから', 'だから', X]),
    rt(['生まれ育った', '生まれ育つ', V, INF, ['past']], ['所', '所', N]),
  ],
  // te-miru: 〜にしてみれば.
  [
    'te-miru',
    rt(['やってみる', 'やる', V, INF, ['attempt (〜てみる)'], 'ヤッテミル']),
    rt(
      ['私', '私', 'pron'],
      ['に', 'に', P],
      ['してみれば', 'する', V, INF, ['provisional (〜ば)', 'attempt (〜てみる)'], 'シテミレバ'],
    ),
  ],
  // te-miseru: repeated 見せて 見せて.
  [
    'te-miseru',
    rt(
      ['生き延びて', '生き延びる', V, INF, ['te-form'], 'イキノビテ'],
      ['みせます', 'みせる', V, INF, ['polite'], 'ミセマス'],
    ),
    rt(['見せて', '見せる', V, INF, ['te-form'], 'ミセテ'], ['見せて', '見せる', V, INF, ['te-form'], 'ミセテ']),
  ],
  // to-shitara: ひょっとしたら.
  [
    'to-shitara',
    rt(['だ', 'だ', 'aux'], ['としたら', 'としたら', X]),
    rt(['ひょうっ', 'ひょうっ', 'adv'], ['としたら', 'としたら', X]),
  ],
  // to-shite: だったとしても is ni-shitemo, noun + としても stays.
  [
    'to-shite',
    rt(['先生'], ['としても', 'としても', X]),
    rt(['そう', 'そう', 'adv'], ['だった', 'だった', X], ['としても', 'としても', X]),
  ],
  // ni-shitemo: past verb / だった + としても recovered.
  [
    'ni-shitemo',
    rt(['対戦した', '対戦', N, INF, ['past']], ['としても', 'としても', X]),
    rt(['先生'], ['としても', 'としても', X]),
  ],
  // tokoro-de: past left untagged before ところで.
  [
    'tokoro-de',
    rt(['ところで', 'ところで', 'conj']),
    rt(['まとまった', 'まとまった', undefined, 'word'], ['ところで', 'ところで', 'conj']),
  ],
  // volitional: 〜たろ = だろう, 〜よー / 〜もー; やったろやないか stays.
  [
    'volitional',
    rt(['行こう', '行く', V, INF, ['volitional'], 'イコウ']),
    rt(['言ったろ', '言う', V, INF, ['volitional', 'past'], 'イッタロ']),
  ],
  [
    'volitional',
    rt(['行こう', '行く', V, INF, ['volitional'], 'イコウ']),
    rt(['待ってよー', '待つ', V, INF, ['volitional', 'progressive'], 'マッテヨー']),
  ],
  [
    'volitional',
    rt(
      ['やったろ', 'やる', V, INF, ['volitional', 'past'], 'ヤッタロ'],
      ['や', 'や', P],
      ['ない', 'ない', 'adj'],
      ['か', 'か', P],
    ),
    rt(['所在'], ['もー', 'も', P, 'function', ['volitional'], 'モー']),
  ],
  // wake-da: plain というわけだ / というわけです stay; というわけには / というわけでも / というわけで stay out.
  [
    'wake-da',
    rt(['というわけ', 'というわけ', X], ['だ', 'だ', 'aux']),
    rt(['元どおり'], ['というわけ', 'というわけ', X], ['には', 'には', X], ['いかない', 'いく', V, INF, ['negative']]),
  ],
  [
    'wake-da',
    rt(['というわけ', 'というわけ', X], ['です', 'です', 'aux']),
    rt(['忙しい', '忙しい', 'adj'], ['というわけ', 'というわけ', X], ['でもない', 'でもない', X]),
  ],
  [
    'wake-da',
    rt(['というわけ', 'というわけ', X], ['だ', 'だ', 'aux']),
    rt(['というわけ', 'というわけ', X], ['で', 'だ', 'aux']),
  ],
  // you-da: よう tagged as adjective + だ; さようでございます excluded.
  [
    'you-da',
    rt(['気付いた', '気付く', V, INF, ['past']], ['よう', 'よう', 'adj'], ['だ', 'だ', 'aux'], ['な', 'な', P]),
    rt(['さよう', 'さよう', 'adj'], ['で', 'だ', 'aux']),
  ],
  // koto-ga-aru-sometimes: existential ことがあれば / なければならないことがある.
  [
    'koto-ga-aru-sometimes',
    rt(['遅れる', '遅れる', V], ['ことがある', 'ことがある', X]),
    rt(['できる', 'できる', V], ['ことがあれば', 'ことがある', X, 'expression', ['provisional (〜ば)']]),
  ],
  [
    'koto-ga-aru-sometimes',
    rt(['勝つ', '勝つ', V], ['こと'], ['も', 'も', P], ['ある', 'ある', V]),
    rt(
      ['なければ', 'ない', 'adj', INF, ['provisional (〜ば)']],
      ['ならない', 'なる', V, INF, ['negative']],
      ['ことが', 'こと', N],
      ['ある', 'ある', V],
    ),
  ],
  // koto-wa-nai: quotative ってことはない.
  [
    'koto-wa-nai',
    rt(['急ぐ', '急ぐ', V], ['ことはない', 'ことはない', X]),
    rt(['いけない', 'いける', V, INF, ['negative']], ['って', 'って', P], ['ことはない', 'ことはない', X]),
  ],
  // mono-ka: only the joined ものか / もんか token.
  [
    'mono-ka',
    rt(['消費できる', '消費', N, INF, ['potential']], ['ものか', 'ものか', X]),
    rt(['大切な', '大切', 'adj'], ['もの'], ['か', 'か', P]),
  ],
  // mono-nara: noun-modifying 〜てるものなら.
  [
    'mono-nara',
    rt(['できる', 'できる', V], ['もの'], ['なら', 'だ', 'aux']),
    rt(['入ってる', '入る', V, INF, ['progressive']], ['もの'], ['なら', 'だ', 'aux']),
  ],
];

describe('grammar precision round 6', () => {
  it.each(round6)('%s distinguishes lookalikes (#%#)', (slug, positive, negative) => {
    expect(matches(slug, positive)).toBe(true);
    expect(matches(slug, negative)).toBe(false);
  });
});

// Recoveries after the first precision pass. Tokens follow the production parses
// in the filter-loss sample. Each row is a good use that must match, and a
// lookalike that must stay out.
const recovered: [string, SlimToken[], SlimToken[]][] = [
  // ta-mono-da: reminiscence cues and verbs of thought; literal もの stays out.
  [
    'ta-mono-da',
    rt(
      ['私', '私', 'pron'],
      ['とて', 'とて', P, 'function'],
      ['若い頃', '若い頃', undefined],
      ['は', 'は', P, 'function'],
      ['苦労した', '苦労', N, INF, ['past']],
      ['もの'],
      ['だ', 'だ', 'aux', 'function'],
    ),
    rt(
      ['本人'],
      ['が', 'が', P, 'function'],
      ['書いた', '書く', V, INF, ['past']],
      ['もの'],
      ['だ', 'だ', 'aux', 'function'],
    ),
  ],
  [
    'ta-mono-da',
    rt(
      ['頃'],
      ['は', 'は', P, 'function'],
      ['数学書'],
      ['を', 'を', P, 'function'],
      ['読んでいた', '読む', V, INF, ['past', 'progressive']],
      ['もの'],
      ['だ', 'だ', 'aux', 'function'],
    ),
    rt(
      ['昨日'],
      ['の', 'の', P, 'function'],
      ['夜'],
      ['俺', '俺', 'pron'],
      ['が', 'が', P, 'function'],
      ['集めた', '集める', V, INF, ['past']],
      ['もの'],
      ['だ', 'だ', 'aux', 'function'],
    ),
  ],
  [
    'ta-mono-da',
    rt(
      ['嫌われて', '嫌う', V, INF, ['te-form', 'passive']],
      ['は', 'は', P, 'function'],
      ['落ち込んだ', '落ち込む', V, INF, ['past']],
      ['もの'],
      ['だ', 'だ', 'aux', 'function'],
    ),
    rt(
      ['師匠'],
      ['が', 'が', P, 'function'],
      ['くれた', 'くれる', V, INF, ['past']],
      ['もの'],
      ['だ', 'だ', 'aux', 'function'],
    ),
  ],
  [
    'ta-mono-da',
    rt(
      ['なんと', '何と', 'adv'],
      ['あの', 'あの', 'det'],
      ['一匹狼'],
      ['が', 'が', P, 'function'],
      ['変わった', '変わる', V, INF, ['past']],
      ['もの'],
      ['だ', 'だ', 'aux', 'function'],
    ),
    rt(
      ['オセロ'],
      ['は', 'は', P, 'function'],
      ['アバズレさん'],
      ['が', 'が', P, 'function'],
      ['子どもの頃', '子どもの頃'],
      ['から', 'から', P, 'function'],
      ['持っていた', '持つ', V, INF, ['past', 'progressive']],
      ['もの'],
      ['だ', 'だ', 'aux', 'function'],
      ['そう', 'そう', 'aux', 'function'],
    ),
  ],
  [
    'ta-mono-da',
    rt(
      ['考えた', '考える', V, INF, ['past']],
      ['もの'],
      ['です', 'です', 'aux', 'function'],
      ['ね', 'ね', P, 'function'],
    ),
    rt(
      ['この', 'この', 'det'],
      ['遺書'],
      ['は', 'は', P, 'function'],
      ['あんた', 'あんた', 'pron'],
      ['が', 'が', P, 'function'],
      ['書いた', '書く', V, INF, ['past']],
      ['もの'],
      ['だ', 'だ', 'aux', 'function'],
    ),
  ],
  [
    'ta-mono-da',
    rt(
      ['よくも', 'よくも', 'adv'],
      ['あんな', 'あんな', 'det'],
      ['偉そうな', '偉そう', 'adj'],
      ['こと'],
      ['を', 'を', P, 'function'],
      ['言えた', '言える', V, INF, ['past']],
      ['もの'],
      ['だ', 'だ', 'aux', 'function'],
    ),
    rt(
      ['これ', 'これ', 'pron'],
      ['は', 'は', P, 'function'],
      ['凛'],
      ['が', 'が', P, 'function'],
      ['くれた', 'くれる', V, INF, ['past']],
      ['もの'],
      ['です', 'です', 'aux', 'function'],
    ),
  ],
  [
    'ta-mono-da',
    rt(
      ['俺', '俺', 'pron'],
      ['も', 'も', P, 'function'],
      ['最初'],
      ['は', 'は', P, 'function'],
      ['そう', 'そう', 'adv'],
      ['思った', '思う', V, INF, ['past']],
      ['もの'],
      ['だ', 'だ', 'aux', 'function'],
    ),
    rt(
      ['兄'],
      ['が', 'が', P, 'function'],
      ['作り出した', '作り出す', V, INF, ['past']],
      ['もの'],
      ['だ', 'だ', 'aux', 'function'],
    ),
  ],
  // te-miru: してみれば "try and see". に + してみれば stays out, including ツインテール.
  [
    'te-miru',
    rt(
      ['お願い', 'お願い', X, 'expression'],
      ['してみれば', 'する', V, INF, ['provisional (〜ば)', 'attempt (〜てみる)'], 'シテミレバ'],
    ),
    rt(
      ['俺', '俺', 'pron'],
      ['に', 'に', P, 'function'],
      ['してみれば', 'する', V, INF, ['provisional (〜ば)', 'attempt (〜てみる)'], 'シテミレバ'],
    ),
  ],
  [
    'te-miru',
    rt(
      ['チュー'],
      ['だけ', 'だけ', P, 'function'],
      ['でも', 'でも', X, 'expression'],
      ['してみれば', 'する', V, INF, ['provisional (〜ば)', 'attempt (〜てみる)'], 'シテミレバ'],
    ),
    rt(
      ['犯人'],
      ['に', 'に', P, 'function'],
      ['してみれば', 'する', V, INF, ['provisional (〜ば)', 'attempt (〜てみる)'], 'シテミレバ'],
    ),
  ],
  [
    'te-miru',
    rt(
      ['試合'],
      ['を', 'を', P, 'function'],
      ['してみれば', 'する', V, INF, ['provisional (〜ば)', 'attempt (〜てみる)'], 'シテミレバ'],
    ),
    rt(
      ['してみれば', 'する', V, INF, ['provisional (〜ば)', 'attempt (〜てみる)'], 'シテミレバ'],
      ['この', 'この', 'det'],
      ['臭い'],
    ),
  ],
  [
    'te-miru',
    rt(
      ['一度', '一度', 'adv'],
      ['電話'],
      ['して', 'する', V, INF, ['te-form']],
      ['みれば', 'みる', V, INF, ['provisional (〜ば)']],
    ),
    rt(
      ['ツインテール', 'ツインテール', N, 'compound'],
      ['に', 'に', P, 'function'],
      ['してみれば', 'する', V, INF, ['provisional (〜ば)', 'attempt (〜てみる)'], 'シテミレバ'],
    ),
  ],
  [
    'te-miru',
    rt(['失敗して', '失敗する', V, INF, ['te-form']], ['みれば', 'みる', V, INF, ['provisional (〜ば)']]),
    rt(
      ['観光客'],
      ['に', 'に', P, 'function'],
      ['してみれば', 'する', V, INF, ['provisional (〜ば)', 'attempt (〜てみる)'], 'シテミレバ'],
    ),
  ],
  // passive: どうか plus a real passive stays; どうかされた stays out.
  [
    'passive',
    rt(
      ['どう', 'どう', 'adv'],
      ['か', 'か', P, 'function'],
      ['どうか', 'どうか', 'adv'],
      ['呪われて', '呪う', V, INF, ['te-form', 'passive'], 'ノロワレテ'],
    ),
    rt(
      ['どう', 'どう', 'adv'],
      ['か', 'か', P, 'function'],
      ['された', 'する', V, INF, ['past', 'passive'], 'サレタ'],
      ['の', 'の', P, 'function'],
    ),
  ],
  [
    'passive',
    rt(['どうか', 'どうか', 'adv'], ['呪われた', '呪う', V, INF, ['past', 'passive'], 'ノロワレタ']),
    rt(['どうか', 'どうか', 'adv'], ['された', 'する', V, INF, ['past', 'passive'], 'サレタ']),
  ],
  [
    'passive',
    rt(
      ['どう', 'どう', 'adv'],
      ['か', 'か', P, 'function'],
      ['呼ばれた', '呼ぶ', V, INF, ['past', 'passive'], 'ヨバレタ'],
    ),
    rt(['どう', 'どう', 'adv'], ['か', 'か', P, 'function'], ['された', 'する', V, INF, ['past', 'passive'], 'サレタ']),
  ],
  // causative-passive: past negative stays; non-past させられない stays out.
  [
    'causative-passive',
    rt([
      '食べさせられなかった',
      '食べる',
      V,
      INF,
      ['past', 'negative', 'potential / passive', 'causative'],
      'タベサセラレナカッタ',
    ]),
    rt([
      'ヤケドさせられない',
      'ヤケド',
      N,
      INF,
      ['negative', 'potential / passive', 'causative'],
      'ヤケドサセラレナイ',
    ]),
  ],
  [
    'causative-passive',
    rt(['待たされなかった', '待つ', V, INF, ['past', 'negative', 'passive', 'causative'], 'マタサレナカッタ']),
    rt(['満足させられない', '満足', N, INF, ['negative', 'potential / passive', 'causative'], 'マンゾクサセラレナイ']),
  ],
  [
    'causative-passive',
    rt(['飲まされなかった', '飲む', V, INF, ['past', 'negative', 'passive', 'causative'], 'ノマサレナカッタ']),
    rt(['させられない', 'する', V, INF, ['negative', 'potential / passive', 'causative'], 'サセラレナイ']),
  ],
  [
    'causative-passive',
    rt([
      '食べさせられなかった',
      '食べる',
      V,
      INF,
      ['past', 'negative', 'potential / passive', 'causative'],
      'タベサセラレナカッタ',
    ]),
    rt([
      '成立させられなかった',
      '成立',
      N,
      INF,
      ['past', 'negative', 'potential / passive', 'causative'],
      'セイリツサセラレナカッタ',
    ]),
  ],
  [
    'causative-passive',
    rt([
      '食べさせられなかった',
      '食べる',
      V,
      INF,
      ['past', 'negative', 'potential / passive', 'causative'],
      'タベサセラレナカッタ',
    ]),
    rt([
      '満足させられなかった',
      '満足',
      N,
      INF,
      ['past', 'negative', 'potential / passive', 'causative'],
      'マンゾクサセラレナカッタ',
    ]),
  ],
  [
    'causative-passive',
    rt([
      '食べさせられなかった',
      '食べる',
      V,
      INF,
      ['past', 'negative', 'potential / passive', 'causative'],
      'タベサセラレナカッタ',
    ]),
    rt([
      '翻意させられなかった',
      '翻意',
      N,
      INF,
      ['past', 'negative', 'potential / passive', 'causative'],
      'ホンイサセラレナカッタ',
    ]),
  ],
  [
    'causative-passive',
    rt([
      '食べさせられなかった',
      '食べる',
      V,
      INF,
      ['past', 'negative', 'potential / passive', 'causative'],
      'タベサセラレナカッタ',
    ]),
    rt([
      'させられなかった',
      'する',
      V,
      INF,
      ['past', 'negative', 'potential / passive', 'causative'],
      'サセラレナカッタ',
    ]),
  ],
  // volitional: 行こうよー stays; dictionary form + よー stays out.
  [
    'volitional',
    rt(['行こう', '行く', V, INF, ['volitional'], 'イコウ'], ['よー', 'よ', P, 'function', undefined, 'ヨー']),
    rt(['頑張るよー', '頑張る', V, INF, ['volitional'], 'ガンバルヨー']),
  ],
  [
    'volitional',
    rt(['行こうよー', '行く', V, INF, ['volitional'], 'イコウヨー']),
    rt(['帰るよー', '帰る', V, INF, ['volitional'], 'カエルヨー']),
  ],
  [
    'volitional',
    rt(['しようよー', 'する', V, INF, ['volitional'], 'シヨウヨー']),
    rt(['買うよー', '買う', V, INF, ['volitional'], 'カウヨー']),
  ],
  [
    'volitional',
    rt(['帰ろうよー', '帰る', V, INF, ['volitional'], 'カエロウヨー']),
    rt(['待ってよー', '待つ', V, INF, ['volitional', 'progressive'], 'マッテヨー']),
  ],
  // to-shite: kana pronouns and nouns + としても.
  [
    'to-shite',
    rt(['あなた', 'あなた', 'pron'], ['としても', 'としても', X, 'expression']),
    rt(['そう', 'そう', 'adv'], ['だった', 'だった', X, 'expression'], ['としても', 'としても', X, 'expression']),
  ],
  [
    'to-shite',
    rt(['ぼく', 'ぼく', 'pron'], ['としても', 'としても', X, 'expression']),
    rt(['辿り着けた', '辿り着く', V, INF, ['past']], ['としても', 'としても', X, 'expression']),
  ],
  [
    'to-shite',
    rt(['どなた', 'どなた', 'pron'], ['としても', 'としても', X, 'expression']),
    rt(['対戦した', '対戦', N, INF, ['past']], ['としても', 'としても', X, 'expression']),
  ],
  [
    'to-shite',
    rt(['がっこう'], ['としても', 'としても', X, 'expression']),
    rt(['ちゃん'], ['としても', 'としても', X, 'expression']),
  ],
  [
    'to-shite',
    rt(['先生'], ['としても', 'としても', X, 'expression']),
    rt(['よう', 'よう', 'suf'], ['としても', 'としても', X, 'expression']),
  ],
];

describe('grammar precision recoveries', () => {
  it.each(recovered)('%s distinguishes lookalikes (#%#)', (slug, positive, negative) => {
    expect(matches(slug, positive)).toBe(true);
    expect(matches(slug, negative)).toBe(false);
  });
});

// Production-shaped tokens for the later filter fixes. せぬ of a する-verb is one
// noun token; というわけ, でもない and には are single exp tokens.
const laterFixes: [string, SlimToken[], SlimToken[]][] = [
  [
    'nu-classical',
    rt(['手加減せぬ', '手加減', N, INF, ['negative (〜ぬ)'], 'テカゲンセヌ'], ['ぞ', 'ぞ', P, 'function']),
    rt(['だぬ', 'だ', 'aux', 'function', ['negative (〜ぬ)'], 'ダヌ']),
  ],
  [
    'nu-classical',
    rt(['口外せぬ', '口外', N, INF, ['negative (〜ぬ)'], 'コウガイセヌ'], ['ように', 'ように', X, 'expression']),
    rt(['柔いぬ', '柔い', 'adj', 'word', ['negative (〜ぬ)'], 'ヤワイヌ']),
  ],
  [
    'nu-classical',
    rt(
      ['この'],
      ['世'],
      ['に', 'に', P, 'function'],
      ['存在せぬ', '存在', N, INF, ['negative (〜ぬ)'], 'ソンザイセヌ'],
    ),
    rt(['だぬ', 'だ', 'aux', 'function', ['negative (〜ぬ)'], 'ダヌ']),
  ],
  [
    'mono-nara',
    rt(
      ['起きていよう', '起きる', V, INF, ['progressive', 'volitional'], 'オキテイヨウ'],
      ['もの'],
      ['なら', 'だ', 'aux', 'function'],
    ),
    rt(['入ってる', '入る', V, INF, ['progressive']], ['もの'], ['なら', 'だ', 'aux', 'function']),
  ],
  [
    'koto-ga-aru-sometimes',
    rt(['進む', '進む', V], ['こと'], ['も', 'も', P, 'function'], ['あれば', 'ある', V, INF, ['provisional (〜ば)']]),
    rt(['できる', 'できる', V], ['ことがあれば', 'ことがある', X, 'expression', ['provisional (〜ば)']]),
  ],
  [
    'potential',
    rt(['出られてない', '出る', V, INF, ['potential / passive', 'progressive'], 'デラレテナイ']),
    rt(['捨てられている', '捨てる', V, INF, ['potential / passive', 'progressive'], 'ステラレテイル']),
  ],
  [
    'potential',
    rt(['隠れられてない', '隠れる', V, INF, ['potential / passive', 'progressive'], 'カクレラレテナイ']),
    rt(['求められてる', '求める', V, INF, ['potential / passive', 'progressive'], 'モトメラレテル']),
  ],
  [
    'mono-ka',
    rt(['冗談'], ['な', 'だ', 'aux', 'function'], ['もん'], ['か', 'か', P, 'function']),
    rt(['説明した', '説明', N, INF, ['past']], ['ものか', 'ものか', X, 'expression']),
  ],
  [
    'mono-ka',
    rt(['冗談'], ['な', 'だ', 'aux', 'function'], ['もの'], ['か', 'か', P, 'function']),
    rt(
      ['バリア'],
      ['みたい', 'みたい', 'aux', 'function'],
      ['な', 'だ', 'aux', 'function'],
      ['もん'],
      ['か', 'か', P, 'function'],
    ),
  ],
  [
    'mono-ka',
    rt(['冗談'], ['な', 'だ', 'aux', 'function'], ['もの'], ['か', 'か', P, 'function']),
    rt(
      ['甲子園'],
      ['みてぇ', 'みたい', 'aux', 'function'],
      ['な', 'だ', 'aux', 'function'],
      ['もん'],
      ['か', 'か', P, 'function'],
    ),
  ],
  [
    'wake-de-wa-nai',
    rt(
      ['忙しい', '忙しい', 'adj'],
      ['というわけ', 'というわけ', X, 'expression'],
      ['でもない', 'でもない', X, 'expression'],
    ),
    rt(['わけ'], ['だ', 'だ', 'aux', 'function']),
  ],
  [
    'wake-de-wa-nai',
    rt(['くれた', 'くれる', V, INF, ['past']], ['わけ'], ['でも', 'でも', X, 'expression'], ['ない', 'ない', 'adj']),
    rt(['というわけ', 'というわけ', X, 'expression'], ['で', 'だ', 'aux', 'function']),
  ],
  [
    'wake-de-wa-nai',
    rt(
      ['健康体'],
      ['というわけ', 'というわけ', X, 'expression'],
      ['でもありません', 'でもありません', X, 'expression'],
    ),
    rt(['わけ'], ['だ', 'だ', 'aux', 'function']),
  ],
  [
    'wake-ni-wa-ikanai',
    rt(
      ['というわけ', 'というわけ', X, 'expression'],
      ['には', 'には', X, 'expression'],
      ['いかない', 'いく', V, INF, ['negative']],
    ),
    rt(['わけ'], ['には', 'には', X, 'expression'], ['いく', 'いく', V]),
  ],
  [
    'wake-ni-wa-ikanai',
    rt(
      ['元どおり'],
      ['というわけ', 'というわけ', X, 'expression'],
      ['には', 'には', X, 'expression'],
      ['いかない', 'いく', V, INF, ['negative']],
    ),
    rt(['というわけ', 'というわけ', X, 'expression'], ['だ', 'だ', 'aux', 'function']),
  ],
];

describe('grammar precision later fixes', () => {
  it.each(laterFixes)('%s distinguishes lookalikes (#%#)', (slug, positive, negative) => {
    expect(matches(slug, positive)).toBe(true);
    expect(matches(slug, negative)).toBe(false);
  });
});
