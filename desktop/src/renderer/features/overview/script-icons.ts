import {
  Blocks,
  Castle,
  Compass,
  Crosshair,
  FilePlay,
  Flame,
  FlaskConical,
  Gem,
  Ghost,
  Orbit,
  RefreshCw,
  Repeat,
  Shield,
  Sparkles,
  Swords,
  Trophy,
  Users,
  Wrench,
  type IconNode,
} from 'lucide';
import { isHelperModule } from '../../../shared/scriptNames.js';

export type ScriptKind = 'script' | 'module';

export type ScriptIconTone =
  | 'activity'
  | 'awakening'
  | 'duel'
  | 'explore'
  | 'guild'
  | 'hyakki'
  | 'module'
  | 'party'
  | 'realm'
  | 'script'
  | 'souls'
  | 'test';

export interface ScriptIconSpec {
  kind: ScriptKind;
  feature: ScriptIconTone;
  tone: ScriptIconTone;
  icon: IconNode;
  kindLabel: string;
  kindTitle: string;
}

interface FeatureRule {
  feature: Exclude<ScriptIconTone, 'script' | 'module'>;
  pattern: RegExp;
  scriptIcon: IconNode;
  moduleIcon: IconNode;
}

// Match specific compound features (e.g. 寮突破) before broader ones (e.g. 突破).
const FEATURE_RULES: readonly FeatureRule[] = [
  {
    feature: 'guild',
    pattern: /阴阳寮|寮突破|寮结界|寮|guild/i,
    scriptIcon: Castle,
    moduleIcon: Shield,
  },
  {
    feature: 'realm',
    pattern: /结界突破|结界|突破|realm/i,
    scriptIcon: Swords,
    moduleIcon: Crosshair,
  },
  {
    feature: 'souls',
    pattern: /御魂|魂土|魂王|魂十|souls?|yuhun/i,
    scriptIcon: Gem,
    moduleIcon: Orbit,
  },
  {
    feature: 'awakening',
    pattern: /觉醒|awakening|juexing/i,
    scriptIcon: Flame,
    moduleIcon: Sparkles,
  },
  {
    feature: 'activity',
    pattern: /活动|循环|爬塔|event|activity|loop/i,
    scriptIcon: Repeat,
    moduleIcon: RefreshCw,
  },
  {
    feature: 'party',
    pattern: /组队|多开|协战|party|team/i,
    scriptIcon: Users,
    moduleIcon: Users,
  },
  {
    feature: 'hyakki',
    pattern: /百鬼|hyakki/i,
    scriptIcon: Ghost,
    moduleIcon: Ghost,
  },
  {
    feature: 'duel',
    pattern: /斗技|演武|鬼兵|对弈|duel|pvp/i,
    scriptIcon: Trophy,
    moduleIcon: Trophy,
  },
  {
    feature: 'explore',
    pattern: /探索|狗粮|秘闻|explore/i,
    scriptIcon: Compass,
    moduleIcon: Compass,
  },
  {
    feature: 'test',
    pattern: /测试|调试|示例|test|debug|demo/i,
    scriptIcon: FlaskConical,
    moduleIcon: Wrench,
  },
];

function matchFeature(name: string): FeatureRule | undefined {
  const normalized = name.replace(/\\/g, '/');
  const slash = normalized.lastIndexOf('/');
  const folder = slash >= 0 ? normalized.slice(0, slash) : '';
  const base = slash >= 0 ? normalized.slice(slash + 1) : normalized;
  const stem = base.replace(/\.py$/i, '').replace(/^_+/, '');

  for (const rule of FEATURE_RULES) {
    if (rule.pattern.test(stem)) return rule;
  }
  if (folder) {
    for (const rule of FEATURE_RULES) {
      if (rule.pattern.test(folder)) return rule;
    }
  }
  return undefined;
}

export function scriptIcon(name: string): ScriptIconSpec {
  const module = isHelperModule(name);
  const kind: ScriptKind = module ? 'module' : 'script';
  const rule = matchFeature(name);
  const feature: ScriptIconTone = rule?.feature ?? kind;
  const icon = rule ? (module ? rule.moduleIcon : rule.scriptIcon) : (module ? Blocks : FilePlay);
  return {
    kind,
    feature,
    tone: feature,
    icon,
    kindLabel: module ? '功能模块' : '任务脚本',
    kindTitle: module ? '功能模块（仅供其他脚本导入，不能单独运行）' : '任务脚本（可直接运行）',
  };
}
