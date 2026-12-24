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
const symbol = (s: string): SlimToken => ({ ...token(s), kind: 'symbol' });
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
  // + 話し合うんだよ! (buusKPxJ3rLX)
  // - 釣り合わないだろうなぁ》 (S67jDrlKw-SP)
  [
    'au-mutual',
    [token('話し合う', 'verb'), exp('んだ'), prt('よ')],
    [token('釣り合わない', 'verb', '釣り合う', 'negative'), token('だろう', 'aux', 'だ'), prt('なぁ')],
  ],
  // + 調べれば調べるほど (XzNYHT3DX_ls)
  // - なってみれば 思ったほど 寂しいとは感じない。 (g8QPXx1YSYsT)
  [
    'ba-hodo',
    [token('調べれば', 'verb', '調べる', 'provisional (〜ば)'), token('調べる', 'verb'), prt('ほど')],
    [
      token('なってみれば', 'verb', 'なる', 'provisional (〜ば)', 'attempt (〜てみる)'),
      token('思った', 'verb', '思う', 'past'),
      prt('ほど'),
      token('寂しい', 'adj'),
    ],
  ],
  // + 私に力がないばかりに (-oSseSgGW3CP)
  // - 満天の星はまばゆいばかりに輝き、三日月の明かりが、煌々と自分たちを照らしている。 (HFziSuCAonPK)
  [
    'bakari-ni',
    [prt('が'), token('ない', 'adj'), exp('ばかりに')],
    [prt('は'), token('まばゆい', 'adj'), exp('ばかりに'), token('輝き', 'verb', '輝く', 'continuative')],
  ],
  // + 1年ぶりに ここに来て- (kwMys75KYLah)
  // - その見事な戦いぶりに免じてな。 (ZzUNQ0VbZ0uU)
  [
    'buri-ni',
    [token('1年'), token('ぶり', 'suf'), prt('に'), exp('ここに来て')],
    [
      token('見事な', 'adj', '見事'),
      token('戦い'),
      token('ぶり', 'suf'),
      prt('に'),
      token('免じて', 'verb', '免ずる'),
      prt('な'),
    ],
  ],
  // + 納得させられた。 (9aXGmynTGvj8)
  // - 全部他人事で済ませられる。 (dx9g2aQHhgVU)
  [
    'causative-passive',
    [token('納得させられた', 'noun', '納得する', 'past', 'potential / passive', 'causative'), symbol('。')],
    [
      token('他人事'),
      prt('で'),
      token('済ませられる', 'verb', '済む', 'potential / passive', 'causative'),
      symbol('。'),
    ],
  ],
  // + 考えるだに おぞましい (u7iif5OwVEVF)
  // - こっちは もつ鍋だに (RMr_nai60D2l)
  ['dani', [token('考える', 'verb'), prt('だに'), token('おぞましい', 'adj')], [token('もつ鍋'), prt('だに')]],
  // + 言い出せんかったんよ (3zrrVc11OEyE)
  // - ま それもありだそう (x0Mj9JZ6nu4j)
  [
    'dasu',
    [
      token('言い出せんかった', 'verb', '言い出す', 'past', 'negative', 'kansai dialect', 'potential'),
      prt('ん'),
      prt('よ'),
    ],
    [exp('それも'), token('あり', 'verb', 'ある', 'continuative'), token('だそう', 'verb', 'だす', 'volitional')],
  ],
  // + 意味ねえじゃん (6pa7nVJLuhwk)
  // - よしてー! (Su0vd8AwL9a6)
  [
    'ee-slang',
    [token('意味ねえ', 'exp', '意味ない', 'slang (〜え)'), prt('じゃん')],
    [token('よしてー', 'verb', 'よす', 'slang (〜え)', 'desiderative (〜たい)'), symbol('!')],
  ],
  // + 東風 これを見るがよい (9RLMqLm_Ealg)
  // - だとさ 誰か知らんが よかったな (UvkyUiOPJ7rq)
  [
    'ga-ii',
    [token('これ', 'pron'), prt('を'), token('見る', 'verb'), prt('が'), token('よい', 'adj')],
    [
      exp('誰か'),
      token('知らん', 'verb', '知る', 'negative (〜ん)'),
      prt('が'),
      token('よかった', 'adj', 'よい', 'past'),
      prt('な'),
    ],
  ],
  // + 笑えるほどにね (MieVGyzCZwWi)
  // - まだまだ理想には ほど遠いけど (qAeE_tk8egcb)
  [
    'hodo',
    [token('笑える', 'verb'), prt('ほど'), prt('に'), prt('ね')],
    [exp('には'), prt('ほど'), token('遠い', 'adj'), prt('けど')],
  ],
  // + 話を聞いた以上 (Mu7HpGsc8Lm7)
  // - 思った以上にお荷物だ (MxnGDGBFK2vW)
  [
    'ijou-wa',
    [token('話'), prt('を'), token('聞いた', 'verb', '聞く', 'past'), token('以上')],
    [token('思った', 'verb', '思う', 'past'), token('以上'), prt('に'), token('お荷物')],
  ],
  // + ぜひ教えてくれ (J5IAp3UEjL12)
  // - 何それ? わたしまで のけモン? あり得ないんですけど! (maSqFrEdJLNJ)
  [
    'imperative',
    [token('ぜひ', 'adv'), token('教えてくれ', 'verb', '教える', 'imperative', 'done for me (〜てくれる)')],
    [prt('まで'), token('のけ', 'verb', 'のく', 'imperative'), token('モン'), symbol('?')],
  ],
  // + かえって心配ですね (GhaAGcJORn1f)
  // - かえってきたー! (a2YSr4pUEjpy)
  [
    'kaette',
    [token('かえって', 'adv'), token('心配'), token('です', 'aux')],
    [token('かえって', 'adv'), token('きたー', 'verb', 'くる'), symbol('!')],
  ],
  // + 「降参かい？」 (NMIGyeNd2FVb)
  // - 宇佐先生 声 バカでかいから 大丈夫ですよ (nM3mDbYRIBnn)
  [
    'kai',
    [token('降参'), prt('かい'), symbol('？')],
    [token('バカ'), token('で', 'aux', 'だ'), prt('かい'), prt('から')],
  ],
  // + で あるからして (A1UXH9uCfgK0)
  // - 侑から してほしいかも (HjeiDXczskNd)
  [
    'kara-shite',
    [token('ある', 'det'), exp('からして')],
    [token('侑'), prt('から'), token('して', 'verb', 'する', 'te-form'), token('ほしい', 'adj'), prt('かも')],
  ],
  // + "君の絹の花の裾が 風になびく傍らで" (Mj8GoJKhMCfz)
  // - 常に我々の傍らにある (N_EJQSn0nk5Q)
  [
    'katawara',
    [token('に', 'aux', 'だ'), token('なびく', 'verb'), token('傍ら'), prt('で')],
    [token('我々', 'pron'), prt('の'), token('傍ら'), prt('に'), token('ある', 'verb')],
  ],
  // + 思っちゃうこともあるけど (nBBNK6QUJmGl)
  // - 何を迷うことがあんだよ? (z568AZ9tPuoE)
  [
    'koto-ga-aru-sometimes',
    [
      token('思っちゃう', 'verb', '思う', 'completive (〜ちゃう)'),
      token('こと'),
      prt('も'),
      token('ある', 'verb'),
      prt('けど'),
    ],
    [
      token('何', 'pron'),
      prt('を'),
      token('迷う', 'verb'),
      token('ことがあ', 'exp', 'ことがある', 'continuative'),
      exp('んだ'),
      prt('よ'),
    ],
  ],
  // + 涼しいことか... (_VYQ6bqMakFY)
  // - 超人的な絶ってことか (M7qzZ_iYALzA)
  [
    'koto-ka',
    [token('涼しい', 'adj'), token('こと'), prt('か')],
    [token('超人的な', 'noun', '超人的'), token('絶って', 'verb', '絶つ', 'te-form'), token('こと'), prt('か')],
  ],
  // + このことから言えるのは (ouNIRWpTBqE9)
  // - つらいことから逃げ出したのに? (2xOfEyMPXUw5)
  [
    'koto-kara',
    [token('この', 'det'), token('こと'), prt('から'), token('言える', 'verb'), prt('の')],
    [token('つらい', 'adj'), token('こと'), prt('から'), token('逃げ出した', 'verb', '逃げ出す', 'past'), prt('のに')],
  ],
  // + あるのよ! 悔しいことに (pcCc2Tsj43AI)
  // - 大事なことにも気づく。 (bQxFyZ7VuDg2)
  [
    'koto-ni',
    [symbol('!'), token('悔しい', 'adj'), token('こと'), prt('に')],
    [token('大事な', 'adj', '大事'), token('こと'), prt('に'), prt('も'), token('気づく', 'verb')],
  ],
  // + 試験終了までに見つけないと (dKV-odmgQW78)
  // - そこまでになさい! (bXZgEctuiT2B)
  [
    'made-ni',
    [
      token('試験'),
      token('終了'),
      prt('まで'),
      prt('に'),
      token('見つけない', 'verb', '見つける', 'negative'),
      prt('と'),
    ],
    [token('そこ', 'pron'), prt('まで'), prt('に'), token('なさい', 'verb', 'なさる', 'imperative'), symbol('!')],
  ],
  // + 無理もあるまい (CPWRReaSA8Pn)
  // - 何とかまいたな (C6EhwZ3eyN_Q)
  [
    'mai',
    [token('無理'), prt('も'), token('あるまい', 'verb', 'ある', 'negative volitional (〜まい)')],
    [exp('何とか'), token('まいた', 'aux', 'まい', 'past'), prt('な')],
  ],
  // + すさまじきは女傑族 (npCxf0ppR9V7)
  // - まじて もう一回こっくるの? (MKbZqLRKEsp-)
  [
    'majiki',
    [token('すさまじき', 'adj', 'すさまじい', 'attributive (〜き)'), prt('は'), token('女傑')],
    [token('まじて', 'aux', 'まじ', 'te-form'), exp('もう一回')],
  ],
  // + 確信めいたものなら僕にもある (8NzlyDaM3coF)
  // - お前は まだ この結果が ただの偶然だと泣きわめくか? (7k_N8CV3EcQT)
  [
    'meku',
    [token('確信'), token('めいた', 'suf', 'めく', 'past'), token('もの'), token('なら', 'aux', 'だ')],
    [token('だ', 'aux'), prt('と'), token('泣きわめく', 'verb'), prt('か'), symbol('?')],
  ],
  // + 見事なもんだね (Fe678wmDTbcj)
  // - 甘い夢だけ 見てられるもんな (QVf11-7lMkmn)
  [
    'mono-da',
    [token('見事な', 'adj', '見事'), token('もん'), token('だ', 'aux'), prt('ね')],
    [
      prt('だけ'),
      token('見てられる', 'verb', '見る', 'potential / passive', 'progressive'),
      token('もん'),
      token('な', 'aux', 'だ'),
    ],
  ],
  // + そうは言ったものの (kcDHFs8isWpP)
  // - それは刻みつけられたもので、でも祈りを込められたもののようで。 (okjaKQZqB1VH)
  [
    'mono-no',
    [prt('は'), token('言った', 'verb', '言う', 'past'), token('もの'), prt('の')],
    [
      prt('を'),
      token('込められた', 'verb', '込める', 'past', 'potential / passive'),
      token('もの'),
      prt('の'),
      token('よう', 'adj'),
      token('で', 'aux', 'だ'),
    ],
  ],
  // + フッ お前がやった方が早いものを- あの女だって好きな男になら... (OOlOjKulw_J9)
  // - こんなものをか? (6xS7hEm6aKy3)
  [
    'mono-wo',
    [prt('が'), token('早い', 'adj'), token('ものを', 'conj')],
    [token('こんな', 'det'), token('ものを', 'conj'), prt('か'), symbol('?')],
  ],
  // + 貴殿の助言なくして (HWE9YabPYGoj)
  // - 人の腎臓って 片方なくしても大丈夫らしいよ (Oi_wBwadlbCC)
  [
    'nakushite',
    [prt('の'), token('助言'), token('なくして', 'conj')],
    [token('片方'), token('なくして', 'conj'), prt('も'), token('大丈夫', 'adj')],
  ],
  // + 家に着くなり食事も取らずに (7rLOhSbp239y)
  // - 中国の観光旅行をするなり 好きにするがよい (N2K0lz-vUDLZ)
  [
    'nari-as-soon-as',
    [prt('に'), token('着く', 'verb'), prt('なり'), token('食事'), prt('も')],
    [prt('を'), token('する', 'verb'), prt('なり'), token('好き', 'adj')],
  ],
  // + 僕なりに考えた。 (LsgTvhfer3-r)
  // - おかしな身なりのガキどもだ (k4Ce2odILl0l)
  [
    'nari-ni',
    [token('僕', 'pron'), token('なり', 'suf'), prt('に'), token('考えた', 'verb', '考える', 'past'), symbol('。')],
    [token('おかしな', 'det'), token('身なり'), prt('の'), token('ガキども'), token('だ', 'aux')],
  ],
  // + やはり布団に限る (wsrzpkJjL-GC)
  // - あの水原にかぎってー! (sG1HJKT-538y)
  [
    'ni-kagiru',
    [token('やはり', 'adv'), token('布団'), prt('に'), token('限る', 'verb')],
    [token('あの', 'det'), token('水原'), prt('に'), token('かぎってー', 'verb', 'かぎる'), symbol('!')],
  ],
  // + 一本道に見えるが (l9ZsxouFFHN9)
  // - あの沖合に見えるのは... (Y1d9YuZzlXzB)
  [
    'ni-mieru',
    [token('一本道'), prt('に'), token('見える', 'verb'), prt('が')],
    [token('あの', 'det'), token('沖合'), prt('に'), token('見える', 'verb'), prt('の'), prt('は')],
  ],
  // + 手紙にしては短いな (vjsTj9uQK2KF)
  // - あまり長く野放しにしてはおけない (5XPNKhG-Qb1V)
  [
    'ni-shite-wa',
    [token('手紙'), exp('にしては'), token('短い', 'adj'), prt('な')],
    [
      token('長く', 'adj', '長い', 'adverbial (〜く)'),
      token('野放し'),
      exp('にしては'),
      token('おけない', 'verb', 'おける', 'negative'),
    ],
  ],
  // + 顔以外にしとけよ (LGVcqkiF5yMY)
  // - あー ...んな せこいこと言ってっから 怪盗紳士に してやられんだよ! (mVpaD6ntvYGi)
  [
    'ni-suru',
    [
      token('顔'),
      token('以外'),
      prt('に'),
      token('しとけ', 'verb', 'する', 'imperative', 'preparatory (〜おく)'),
      prt('よ'),
    ],
    [
      token('怪盗'),
      token('紳士'),
      prt('に'),
      token('してやられ', 'verb', 'する', 'continuative', 'passive', 'doing for someone, plain (〜てやる)'),
      exp('んだ'),
      prt('よ'),
    ],
  ],
  // + 本来は取るに足らん出来事だ (YdnfbDhpkwN_)
  // - あたしに足りないもの- (Fa0eQoyaOpRO)
  [
    'ni-taru',
    [
      prt('は'),
      token('取る', 'verb'),
      prt('に'),
      token('足らん', 'verb', '足る', 'negative (〜ん)'),
      token('出来事'),
      token('だ', 'aux'),
    ],
    [token('あたし', 'pron'), prt('に'), token('足りない', 'verb', '足りる', 'negative'), token('もの')],
  ],
  // + よきにつけ あしきにつけ 今回のギャンブルは 私たちの運命を大きく変える (nqBFzEr9g9Dy)
  // - 神妙に縄につけ (HUDOXehvsU_B)
  [
    'ni-tsuke',
    [token('あしき', 'adj', 'あし', 'continuative', 'progression toward (〜てくる)'), token('につけ'), token('今回')],
    [token('に', 'aux', 'だ'), token('縄'), prt('に'), token('つけ', 'verb', 'つける', 'continuative')],
  ],
  // + 本日も視界良好につき- (i7gYsrSiCskg)
  // - お縄につきやがれ! (7wlcZJiJdgMn)
  [
    'ni-tsuki',
    [token('視界'), token('良好', 'adj'), exp('につき')],
    [
      token('お縄'),
      prt('に'),
      token('つき', 'verb', 'つく', 'continuative'),
      token('やがれ', 'aux', 'やがる', 'imperative'),
      symbol('!'),
    ],
  ],
  // + さても長きに渡り (Lfofkdu15Lvz)
  // - まず私だけ虎島に渡る (Sf02xf8nT7E3)
  [
    'ni-watatte',
    [prt('も'), token('長き', 'adj', '長し'), exp('に渡り')],
    [prt('だけ'), token('虎島'), prt('に'), token('渡る', 'verb')],
  ],
  // + Lの下で働いた (7CwDgQ-hdggT)
  // - 祭壇の下に隠しんす (eHBIxzrLr3Y4)
  [
    'no-moto-de',
    [token('L', 'noun', 'l'), prt('の'), token('下'), prt('で'), token('働いた', 'verb', '働く', 'past')],
    [token('祭壇'), prt('の'), token('下'), prt('に'), token('隠しんす', 'verb', '隠す')],
  ],
  // + 世界で 一番きれい (GpcSQh8Wcm8N)
  // - そんで一番高いとこで ボールが手に当たってー (vIKdLv39tloU)
  [
    'no-naka-de-ichiban',
    [token('世界'), prt('で'), token('一番', 'adv'), token('きれい', 'adj')],
    [token('そん', 'pron'), prt('で'), token('一番', 'adv'), token('高い', 'adj'), token('とこ')],
  ],
  // + なんせ冬だしのう (NQ1Bzj4K4Pe8)
  // - あのう... (NtfucgZXwqn6)
  ['nou', [token('だ', 'aux'), prt('し'), prt('のう')], [token('あ', 'intj'), prt('のう')]],
  // + 泳ぎ抜いた果てにー (tFyurgIyOJCF)
  // - 蹴り抜く。 (sd-qkIwcBktj)
  [
    'nuku',
    [
      token('泳ぎ', 'verb', '泳ぐ', 'continuative'),
      token('抜いた', 'verb', '抜く', 'past'),
      token('果て'),
      token('にー', 'prt', 'に', 'continuative', 'progressive'),
    ],
    [token('蹴り', 'verb', '蹴る', 'continuative'), token('抜く', 'verb'), symbol('。')],
  ],
  // + おまけに その若さ (5hlTm3eTZuc7)
  // - 君に夢中さ (6EKv96BAVhe2)
  [
    'sa-nominalizer',
    [token('その', 'det'), token('若さ', 'adj', '若い', 'nominalization (〜さ)')],
    [token('君', 'pron'), prt('に'), token('夢中さ', 'adj', '夢中', 'nominalization (〜さ)')],
  ],
  // + それを見た結果 (yQ3jcitbTbjI)
  // - 当然の結果だ (pF2NcLiFCzRq)
  [
    'sono-kekka',
    [prt('を'), token('見た', 'verb', '見る', 'past'), token('結果')],
    [token('当然', 'adj'), prt('の'), token('結果'), token('だ', 'aux')],
  ],
  // + その上 大阪へ転勤 (840QlhSoLJYP)
  // - 何よ その 上からな感じは! (U1G7Hgn0IzhR)
  [
    'sono-ue',
    [token('その', 'det'), token('上'), token('大阪')],
    [prt('よ'), token('その', 'det'), token('上'), prt('から'), token('な', 'aux', 'だ')],
  ],
  // + えっと それで (VMbODqHKF6E8)
  // - 「でもいいだろそれで。 (4t9XBjJVbdU6)
  [
    'sorede',
    [token('えっと', 'intj'), token('それ', 'pron'), prt('で')],
    [token('いい', 'adj'), exp('だろ'), token('それで', 'conj'), symbol('。')],
  ],
  // + 成長したものだ (-YC_geLt8gM2)
  // - 盗んだもんだろうが! (wmcj9h1YGNrC)
  [
    'ta-mono-da',
    [token('成長した', 'noun', '成長する', 'past'), token('もの'), token('だ', 'aux')],
    [token('盗んだ', 'verb', '盗む', 'past'), token('もん'), token('だろう', 'aux', 'だ'), prt('が'), symbol('!')],
  ],
  // + 行ったところでムダ (m4xWZPyz9L6p)
  // - よし 反省したところで (5YCKuRMUXNis)
  [
    'ta-tokoro-de',
    [token('行った', 'verb', '行く', 'past'), token('ところで', 'conj'), token('ムダ')],
    [token('よし', 'intj'), token('反省した', 'noun', '反省する', 'past'), token('ところで', 'conj')],
  ],
  // + 帰る度にチクチク言われるだ (PQy2s3CIyPqQ)
  // - ちょうど今、200度になったので (1-xk2CA7_Inm)
  [
    'tabi-ni',
    [token('帰る', 'verb'), exp('度に'), token('チクチク', 'adv'), token('言われる', 'verb', '言う', 'passive')],
    [token('200'), exp('度に'), token('なった', 'verb', 'なる', 'past'), prt('ので')],
  ],
  // + かまれたら最後 (oLjehGU42DB2)
  // - ここから生きて出られたら 最後の生きがいにー (6idKkUxysHgY)
  [
    'tara-saigo',
    [token('かまれたら', 'verb', 'かむ', 'conditional (〜たら)', 'passive'), token('最後')],
    [
      prt('から'),
      token('生きて', 'verb', '生きる', 'te-form'),
      token('出られたら', 'verb', '出る', 'conditional (〜たら)', 'potential / passive'),
      token('最後'),
      prt('の'),
      token('生きがい'),
    ],
  ],
  // + 責めたりせんよ (6sgtM_WMQV5n)
  // - お前 本当に行きあったりばったりだな (rxwOqCnism53)
  [
    'tari-tari',
    [
      token('責めたり', 'verb', '責める', 'representative (〜たり)'),
      token('せん', 'verb', 'する', 'negative (〜ん)'),
      prt('よ'),
    ],
    [
      exp('本当に'),
      token('行きあったり', 'verb', '行きあう', 'representative (〜たり)'),
      token('ばったり', 'adv'),
      token('だ', 'aux'),
    ],
  ],
  // + 次期当主たるもの (LYo0pwjCypWH)
  // - 1%くらいは期待しといたる (OI3GzatUS7t8)
  [
    'taru',
    [token('次期'), token('当主'), token('たる', 'aux', 'たり'), token('もの')],
    [prt('は'), token('期待しとい', 'noun', '期待'), token('たる', 'aux', 'たり')],
  ],
  // + そう言われて初めて気づいた (F-EHKm7NbXd9)
  // - つきあって 初めての私の誕生日ですし (Axuuryp-EcT3)
  [
    'te-hajimete',
    [
      token('そう', 'adv'),
      token('言われて', 'verb', '言う', 'te-form', 'passive'),
      token('初めて', 'adv'),
      token('気づいた', 'verb', '気づく', 'past'),
    ],
    [token('つきあって', 'verb', 'つきあう', 'te-form'), token('初めて', 'adv'), prt('の'), token('私', 'pron')],
  ],
  // + 教えてくれませんか? (LNZkjU3X5jda)
  // - 悪く思わないでくれ (5FXCRsfZCxZ-)
  [
    'te-kurenai',
    [
      token('教えてくれません', 'verb', '教える', 'negative', 'polite', 'done for me (〜てくれる)'),
      prt('か'),
      symbol('?'),
    ],
    [
      token('悪く', 'adj', '悪い', 'adverbial (〜く)'),
      token('思わないでくれ', 'verb', '思う', 'imperative', 'done for me (〜てくれる)', 'negative'),
    ],
  ],
  // + "空砲で撃て"とありましてね (I8C13M3BVB2Z)
  // - 「悪い姿勢にも色々とあってね」 (wwDatCBggGAN)
  [
    'to-atte',
    [
      token('撃て', 'verb', '撃つ', 'imperative'),
      prt('と'),
      token('ありまして', 'verb', 'ある', 'te-form', 'polite'),
      prt('ね'),
    ],
    [prt('も'), token('色々', 'adv'), prt('と'), token('あって', 'verb', 'ある', 'te-form'), prt('ね')],
  ],
  // + 格好といえば ん? (RlQRFXHx6Fmg)
  // - って 言えばいいんです (wTMSlwBJ3qjX)
  [
    'to-ieba',
    [token('格好'), prt('と'), token('いえば', 'verb', 'いう', 'provisional (〜ば)'), token('ん', 'intj')],
    [prt('って'), token('言えば', 'verb', '言う', 'provisional (〜ば)'), token('いい', 'adj'), exp('んです')],
  ],
  // + よっぽどデーン人が憎いと見える (KBIreb8XVbzG)
  // - その目 僕と見えた時とは別物だ (v5XzpL4SLUj9)
  [
    'to-mieru',
    [prt('が'), token('憎い', 'adj'), prt('と'), token('見える', 'verb')],
    [token('僕', 'pron'), prt('と'), token('見えた', 'verb', '見える', 'past'), token('時'), exp('とは')],
  ],
  // + 間違えるところだった (Gp2Tsl5_LINy)
  // - 女が下克上できるところだ (Hg-raphAB81s)
  [
    'tokoro-da',
    [token('間違える', 'verb'), token('ところ'), exp('だった')],
    [prt('が'), token('下克上'), token('できる', 'verb'), token('ところ'), token('だ', 'aux')],
  ],
  // + 若者の無知を笑いつつ (FsSRoXX430rB)
  // - 痛っ つつ... (Lv8ft9Q-n-g2)
  [
    'tsutsu',
    [prt('を'), token('笑い', 'verb', '笑う', 'continuative'), prt('つつ')],
    [token('痛っ', 'intj'), prt('つつ')],
  ],
  // + でも 2人きり (5dwaSU73ohI0)
  // - はい ねりきり! (XPTcMdxquN-Q)
  ['tsuzuku-kiri', [token('2人'), prt('きり')], [token('ねり'), prt('きり'), symbol('!')]],
  // + やりづれえうえに不気味だ (pvNttlzNHTRs)
  // - 間に合う時は ちゃんと止まって 上に跳べ はい (pCcD_8iEzYBr)
  [
    'ue-ni',
    [token('やりづれえ', 'verb'), token('うえ'), prt('に'), token('不気味', 'adj'), token('だ', 'aux')],
    [
      token('ちゃんと', 'adv'),
      token('止まって', 'verb', '止まる', 'te-form'),
      token('上'),
      prt('に'),
      token('跳べ', 'verb', '跳べる', 'continuative'),
    ],
  ],
  // + 何ら変わらぬわ (b_1CP6kqreZK)
  // - わ 分かったよ (70RJs8ABzrd1)
  [
    'wa-emphasis',
    [token('何ら', 'adv'), exp('変わらぬ'), prt('わ')],
    [prt('わ'), token('分かった', 'verb', '分かる', 'past')],
  ],
  // + それはもちろん (z6YNSi0FYuIb)
  // - も... もちろんです (etCf-lJPiLR3)
  [
    'wa-mochiron',
    [token('それ', 'pron'), prt('は'), token('もちろん', 'adv')],
    [prt('も'), token('もちろん', 'adv'), token('です', 'aux')],
  ],
  // + 人間はおろかー (y7fq1ZksIYiy)
  // - 僕は 愚かか (LgVImpwnka6m)
  [
    'wa-oroka',
    [token('人間'), prt('は'), token('おろかー', 'adj', 'おろか')],
    [token('僕', 'pron'), prt('は'), token('愚か', 'adj'), prt('か')],
  ],
  // + 僕をはじめ、みんなが振り返る。 (h1OioxrLJAk2)
  // - では 柱合会議を始め... (DAarrajl2E6t)
  [
    'wo-hajime',
    [token('僕', 'pron'), prt('を'), token('はじめ'), token('みんな')],
    [token('合', 'suf'), token('会議'), prt('を'), token('始め')],
  ],
  // + 私は スポーツを通じて (aWh4Yin1qC1J)
  // - 無理を通して殴って戻す (w7QG1VSx7V0i)
  [
    'wo-tsuujite',
    [token('スポーツ'), prt('を'), token('通じて', 'verb', '通じる', 'te-form')],
    [
      token('無理'),
      prt('を'),
      token('通して', 'verb', '通す', 'te-form'),
      token('殴って', 'verb', '殴る', 'te-form'),
      token('戻す', 'verb'),
    ],
  ],
  // + おっと 幕之内が やや後退 (CfOCg5HtJkVn)
  // - ややっ あれは! (m1OIx5d0_KN-)
  ['yaya', [prt('が'), token('やや', 'adv'), token('後退')], [token('ややっ', 'adv', 'やや'), token('あれ', 'pron')]],
  // + 通じづらいんだよ (UOg5L_0PyeNU)
  // - 自分の肩を抱くその手を一層強く握りしめ、辛そうに表情を歪める。 (vgWlwXBdqKOH)
  [
    'zurai',
    [token('通じ', 'verb', '通じる', 'continuative'), token('づらい', 'suf'), exp('んだ'), prt('よ')],
    [
      token('一層', 'adv'),
      token('強く', 'adj', '強い', 'adverbial (〜く)'),
      token('握りしめ', 'verb', '握りしめる', 'continuative'),
      token('辛そう', 'adj', '辛い', 'looks like (〜そう)'),
      token('に', 'aux', 'だ'),
      token('表情'),
    ],
  ],
  // r9 recoveries
  // + 検査の結果、少女の体内、とくに脳の周辺に未知の病巣が点在することが確認された。 (QVRCVPqV1CMQ)
  // - あの テストの結果 張り出されたよ (085-cG8427Im)
  [
    'sono-kekka',
    [token('検査'), prt('の'), token('結果'), symbol('、'), token('少女'), prt('の'), token('体内')],
    [
      token('あの', 'det'),
      token('テスト'),
      prt('の'),
      token('結果'),
      token('張り出された', 'verb', '張り出す', 'past', 'passive'),
      prt('よ'),
    ],
  ],
  // + 今 頑なになっているのは　そちらの方に見えるがね (CfjShRe6O1-t)
  // - あの沖合に見えるのは... (Y1d9YuZzlXzB)
  [
    'ni-mieru',
    [token('そちら', 'pron'), prt('の'), token('方'), prt('に'), token('見える', 'verb'), prt('が'), prt('ね')],
    [token('あの', 'det'), token('沖合'), prt('に'), token('見える', 'verb'), prt('の'), prt('は')],
  ],
  // + そりゃ楽な道を選んだもんだ (YNZ6J7EXxQLB)
  // - お前のために特別に選んだものだ　分かるかね? (prVpjzDOwnY-)
  [
    'ta-mono-da',
    [
      token('そりゃ', 'pron'),
      token('楽な', 'noun', '楽'),
      token('道'),
      prt('を'),
      token('選んだ', 'verb', '選ぶ', 'past'),
      token('もん'),
      token('だ', 'aux'),
    ],
    [
      token('ために', 'exp'),
      token('特別', 'adj'),
      token('に', 'aux', 'だ'),
      token('選んだ', 'verb', '選ぶ', 'past'),
      token('もの'),
      token('だ', 'aux'),
    ],
  ],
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

// Good sentences the tightened filters still have to match, next to the look-alike each one keeps out.
const keptMatches: [string, SlimToken[], SlimToken[]][] = [
  [
    'ba-hodo',
    [token('勉強すれば', 'noun', '勉強', 'provisional (〜ば)'), verb('する'), prt('ほど')],
    [token('勉強すれば', 'noun', '勉強', 'provisional (〜ば)'), verb('できる'), prt('ほど')],
  ],
  [
    'sono-kekka',
    [token('今回'), prt('の'), token('作戦'), symbol('、'), token('その', 'det'), token('結果')],
    [token('今回'), prt('の'), token('結果')],
  ],
  ['volitional', [verb('飲もー', '飲む', 'volitional')], [token('涙もー', 'noun', '涙', 'volitional')]],
];

describe('grammar precision keeps good matches', () => {
  it.each(keptMatches)('%s distinguishes lookalikes (#%#)', (slug, positive, negative) => {
    expect(matches(slug, positive)).toBe(true);
    expect(matches(slug, negative)).toBe(false);
  });
});
