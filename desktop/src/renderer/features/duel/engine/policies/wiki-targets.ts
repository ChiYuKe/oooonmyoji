import type { HeroDefinition } from '../core/definitions';
import type { UnitState } from '../core/types';

// 灰机阴阳师 Wiki「式神AI」 https://yys.huijiwiki.com/wiki/式神AI
// Positive percentages prefer below, negative percentages prefer above.
// Only plain enemy preferences belong here. State-dependent choices stay in hero policies.
type Preference = number | 'min' | 'max' | 'ratioMin' | 'ratioMax';
const preferences: Record<number, Partial<Record<number, Preference>>> = {
  611: { 3: "min" }, // 大天狗·高天铁羽
  609: { 3: "max" }, // 咲耶
  608: { 1: 20, 3: "max" }, // 石长姬
  603: { 3: "max" }, // 毗沙门天
  599: { 1: 20, 3: "max" }, // 蚀月吸血姬
  598: { 1: 20 }, // 灼华桃花妖
  593: { 3: "max" }, // 妖刀姬·绯夜猎刃
  592: { 3: "max" }, // 平将门
  591: { 3: "max" }, // 雪御前
  590: { 3: "max" }, // 妙主九命猫
  588: { 3: "max" }, // 李小狼
  586: { 1: 20 }, // 云间不见岳
  585: { 3: "max" }, // 荒骷髅
  584: { 1: 20, 3: "max" }, // 时曜泷夜叉姬
  581: { 3: "max" }, // 歌留多
  579: { 1: 20, 3: "max" }, // 瑶音紧那罗
  578: { 1: 20, 2: 20 }, // 神酿星熊童子
  577: { 3: "max" }, // 鬼金羊
  575: { 1: 20 }, // 封阳君
  574: { 1: 20 }, // 心友犬神
  573: { 1: 20, 3: "max" }, // 龙珏
  572: { 1: 20, 3: "max" }, // 遥念烟烟罗
  571: { 1: 20 }, // 湍津姬
  570: { 1: 20 }, // 祸津神
  569: { 1: 40 }, // 猫川
  568: { 1: 20 }, // 龙吟铃鹿御前
  566: { 1: 20 }, // 晨晖惠比寿
  559: { 3: "min" }, // 本真三尾狐
  556: { 3: "max" }, // 天照
  551: { 1: 20 }, // 寻森小鹿男
  550: { 1: 20 }, // 孔雀明王
  430: { 1: 20, 2: 20 }, // 御馔津呱
  429: { 1: 20 }, // 玉藻前呱
  428: { 1: 20, 2: 20 }, // 雪童子呱
  426: { 1: 20, 2: 20 }, // 荒呱
  424: { 1: 20 }, // 花鸟卷呱
  422: { 1: 20, 2: 20 }, // 妖刀姬呱
  421: { 1: 20 }, // 青行灯呱
  418: { 1: 20 }, // 两面佛呱
  417: { 1: 20, 2: 40 }, // 阎魔呱
  416: { 1: 20, 2: 20 }, // 荒川呱
  415: { 1: 40 }, // 酒吞呱
  414: { 1: 30 }, // 大天狗呱
  404: { 1: 20 }, // 天邪鬼绿
  403: { 1: 20, 3: 20 }, // 唐纸伞妖
  401: { 1: 20 }, // 寄生魂
  400: { 1: 20 }, // 盗墓小鬼
  397: { 1: 20 }, // 坂田银时
  394: { 3: "max" }, // 月读
  393: { 1: 20 }, // 禅心云外镜
  390: { 1: 20 }, // 神启荒
  389: { 1: 20, 3: "max" }, // 须佐之男
  388: { 1: 20 }, // 心狩鬼女红叶
  387: { 1: 20 }, // 嘴平伊之助
  386: { 1: 20, 3: "max" }, // 我妻善逸
  382: { 1: 20 }, // 灵海蝶
  371: { 1: 20 }, // 川猿
  367: { 3: "max" }, // 绘世花鸟卷
  366: { 3: "max" }, // 空相面灵气
  364: { 1: 20 }, // 阿修罗
  363: { 1: 20, 2: "max" }, // 帝释天
  358: { 1: 20, 3: "max" }, // 夜溟彼岸花
  357: { 1: 20, 3: 20 }, // 初翎山风
  355: { 1: 20 }, // 麓铭大岳丸
  354: { 1: 20, 3: "max" }, // 待宵姑获鸟
  353: { 1: 20 }, // 紧那罗
  352: { 1: 20 }, // 缚骨清姬
  351: { 1: 20, 2: 20 }, // 铃鹿御前
  350: { 1: 20, 3: "max" }, // 蝎女
  348: { 1: 20, 3: -40 }, // 浮世青行灯
  347: { 1: 40 }, // 缘结神
  346: { 1: 20 }, // 聆海金鱼姬
  345: { 1: "ratioMin", 3: "max" }, // 鬼童丸
  344: { 1: 20 }, // 云外镜
  343: { 1: 20, 3: 20 }, // 天剑韧心鬼切
  342: { 1: 20 }, // 星熊童子
  341: { 1: 20 }, // 鬼王酒吞童子
  338: { 1: 20 }, // 泷夜叉姬
  335: { 1: 50 }, // 蟹姬
  334: { 1: 20, 3: 20 }, // 骁浪荒川之主
  333: { 1: 20, 3: "max" }, // 大岳丸
  331: { 3: "ratioMin" }, // 御怨般若
  330: { 1: 20 }, // 不知火
  329: { 1: 20, 3: 20 }, // 海忍
  327: { 1: 10 }, // 苍风一目连
  326: { 1: 10 }, // 稻荷神御馔津
  325: { 1: 10 }, // 八岐大蛇
  324: { 1: 10 }, // 化鲸
  323: { 1: 10 }, // 天井下
  322: { 1: 20, 3: "max" }, // 炼狱茨木童子
  321: { 1: 10, 2: 10 }, // 入殓师
  319: { 1: 10, 3: 10 }, // 桔梗
  318: { 1: 10, 3: 10 }, // 於菊虫
  317: { 1: 30 }, // 人面树
  315: { 1: 30, 3: "max" }, // 少羽大天狗
  314: { 1: 30 }, // 杀生丸
  313: { 1: 30 }, // 犬夜叉
  312: { 1: "ratioMin", 3: "ratioMin" }, // 鬼切
  311: { 1: 30 }, // 面灵气
  309: { 1: 30, 3: 30 }, // 阿香
  308: { 1: 30, 3: 30 }, // 鬼灯
  307: { 3: 70 }, // 猫掌柜
  303: { 1: 50, 3: 50 }, // 弈
  302: { 1: 50, 2: "max", 3: 40 }, // 小袖之手
  301: { 1: 20 }, // 数珠
  300: { 1: 50, 2: 50 }, // 玉藻前
  298: { 1: 50 }, // 薰
  296: { 1: 50, 3: 50 }, // 山风
  294: { 1: 20 }, // 奴良陆生
  293: { 1: 20 }, // 百目鬼
  292: { 1: 20 }, // 雪童子
  291: { 1: "ratioMin", 2: "ratioMin", 3: "ratioMin" }, // 书翁
  290: { 1: 30 }, // 小松丸
  289: { 1: 20 }, // 兔丸
  288: { 1: 20 }, // 彼岸花
  287: { 1: "ratioMin" }, // 匣中少女
  286: { 1: 30 }, // 以津真天
  285: { 1: 20, 3: 33 }, // 鸩
  283: { 1: 30 }, // 荒
  282: { 1: 20 }, // 金鱼姬
  281: { 1: 20 }, // 烟烟罗
  280: { 1: 20 }, // 辉夜姬
  279: { 1: 20 }, // 花鸟卷
  278: { 1: 20 }, // 白童子
  277: { 1: 20 }, // 黑童子
  276: { 1: 20 }, // 夜叉
  275: { 1: 20 }, // 万年竹
  274: { 1: 20 }, // 古笼火
  273: { 1: 20 }, // 青坊主
  272: { 1: 20 }, // 一目连
  271: { 1: 20 }, // 般若
  270: { 1: 20 }, // 络新妇
  269: { 1: 20 }, // 妖刀姬
  268: { 1: 20 }, // 惠比寿
  267: { 1: 20 }, // 樱花妖
  266: { 1: 20 }, // 青行灯
  265: { 1: "ratioMin", 3: "ratioMin" }, // 茨木童子
  264: { 1: 20, 3: -40 }, // 白狼
  263: { 1: 20 }, // 二口女
  262: { 1: 20 }, // 姑获鸟
  261: { 1: 20 }, // 镰鼬
  260: { 1: 20 }, // 清姬
  258: { 1: 20 }, // 两面佛
  256: { 1: 20 }, // 妖琴师
  255: { 1: 20, 3: 40 }, // 阎魔
  254: { 1: -50, 3: -50 }, // 妖狐
  253: { 1: 20, 3: -40 }, // 吸血姬
  252: { 1: 20 }, // 凤凰火
  251: { 1: 40 }, // 判官
  250: { 1: 20, 3: -40 }, // 青蛙瓷器
  249: { 1: 20 }, // 觉
  248: { 1: 20, 3: "ratioMin" }, // 荒川之主
  246: { 1: 20 }, // 赤舌
  245: { 1: 20 }, // 提灯小僧
  244: { 1: 40 }, // 首无
  243: { 1: 40 }, // 山童
  242: { 1: 20, 3: -40 }, // 傀儡师
  241: { 1: 20, 3: "ratioMin" }, // 蝴蝶精
  238: { 1: 20 }, // 萤草
  237: { 1: 20 }, // 山兔
  236: { 1: 30 }, // 管狐
  234: { 1: 20 }, // 椒图
  233: { 1: 20 }, // 跳跳哥哥
  232: { 1: 20 }, // 铁鼠
  231: { 1: 30 }, // 鬼女红叶
  230: { 1: 20, 3: -40 }, // 独眼小僧
  228: { 1: 20, 3: "max" }, // 丑时之女
  227: { 1: 20 }, // 兵俑
  226: { 1: 20 }, // 跳跳妹妹
  225: { 1: 20 }, // 跳跳弟弟
  224: { 1: 20 }, // 雨女
  223: { 1: 30, 3: -40 }, // 骨女
  222: { 1: 20 }, // 武士之灵
  221: { 1: 20 }, // 食发鬼
  220: { 1: 20, 2: 50 }, // 犬神
  219: { 1: -40 }, // 酒吞童子
  218: { 1: "ratioMax" }, // 鸦天狗
  217: { 1: 30 }, // 大天狗
  216: { 1: 20 }, // 巫蛊师
  215: { 1: 20 }, // 孟婆
  214: { 1: 20 }, // 饿鬼
  213: { 1: 20 }, // 童女
  212: { 1: 20 }, // 童男
  210: { 1: 20 }, // 鬼使白
  209: { 1: 20 }, // 河童
  208: { 1: 20 }, // 狸猫
  207: { 1: 30, 3: -40 }, // 九命猫
  205: { 1: 20 }, // 座敷童子
  203: { 1: 20 }, // 灯笼鬼
  201: { 1: 20 }, // 雪女
  200: { 1: 20 }, // 桃花妖
};

const ratio = (unit: UnitState) => unit.hp / Math.max(1, unit.stats.hp);

export function applyWikiTargets(hero: HeroDefinition): void {
  const rules = preferences[hero.id];
  const select = hero.policy;
  if (!rules || !select) return;
  const slots = new Map(hero.skills.map(skill => [skill.id,
    skill.actionKind === 'basic' ? 1 : Number(skill.id) - hero.id * 10]));
  hero.policy = (context, actorId) => {
    const action = select(context, actorId);
    if (!action || action.shape !== 'single' || action.targetIds.length !== 1 || action.targetRelation === 'ally') return action;
    const rule = rules[slots.get(action.skillId) ?? 0];
    const actor = context.getUnit(actorId);
    const original = context.getUnit(action.targetIds[0]!);
    if (!rule || !actor || actor.unitKind === 'summon' || !original || original.side === actor.side) return action;
    const enemies = context.getLivingUnits(original.side);
    if (enemies.length < 2) return action;
    let target: UnitState;
    if (typeof rule === 'number') {
      const preferred = enemies.filter(enemy => rule > 0 ? ratio(enemy) < rule / 100 : ratio(enemy) > -rule / 100);
      // The source gives no ordering inside the upper band or outside either band.
      const pool = preferred.length ? preferred : enemies;
      target = preferred.length && rule > 0
        ? preferred.reduce((a, b) => ratio(b) < ratio(a) ? b : a)
        : pool.length === 1 ? pool[0]! : pool[Math.min(pool.length - 1, Math.floor(context.random() * pool.length))]!;
    } else {
      const value = rule === 'min' || rule === 'max' ? (unit: UnitState) => unit.hp : ratio;
      const max = rule === 'max' || rule === 'ratioMax';
      target = enemies.reduce((a, b) => (max ? value(b) > value(a) : value(b) < value(a)) ? b : a);
    }
    return { ...action, targetIds: [target.unitId],
      ...(action.selectedTargetId === original.unitId ? { selectedTargetId: target.unitId } : {}) };
  };
}
