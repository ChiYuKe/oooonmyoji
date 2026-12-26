"""Exercise the shipped 鬼兵演武 loop through the real workflow engine without a device."""

import re
from pathlib import Path

from src.oooonmyoji.actions import Action, ActionRegistry, ActionResult, ActionSpec, build_action_registry
from src.oooonmyoji.workflows.dsl import parse_document
from src.oooonmyoji.workflows.engine import WorkflowEngine
from src.oooonmyoji.workflows.loader import WorkflowLoader

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW_FILE = ROOT / 'workflows' / 'entrypoints' / '鬼兵演武.owf'
CHALLENGE = 'assets/templates/oni-drill/oni-drill-challenge.png'
CHALLENGE_FALLBACK = 'assets/templates/oni-drill/oni-drill-challenge-tiao.png'
SETTLEMENT = 'assets/templates/task_6-templates.png'  # 「点击屏幕继续」
SETTLEMENT_V2 = 'assets/templates/generated/souls-party-reward-continue-v2.png'


class Context:
    def check_cancelled(self):
        pass


class Device:
    """脚本化的画面：挑战页 →（点挑战）战斗 → 结算（头几次点击不响应）→ 回挑战页。

    一次 vision.wait_any 就是一场等待：战斗中它会一直等到结算出现，所以这里直接给结果；
    stuck 表示画面卡住、再也认不出。
    """

    def __init__(self, *, waves=1, deaf_taps=0, stuck=None, challenge=True, self_dismiss=False,
                 fallback_after_return=False, change_on_first_tap=False):
        self.waves = waves  # 结算有几屏，每屏要点掉一次
        self.deaf_taps = deaf_taps  # 每场结算头几次点击游戏不响应
        self.stuck = stuck  # 'battle' = 一直停在战斗画面；数字 = 清掉这么多屏后卡住
        self.challenge = challenge  # False = 挑战按钮一直不出现
        self.self_dismiss = self_dismiss  # 结算提示自己消失：识别到它的那一刻画面就已经翻页
        self.page = 'challenge'
        self.back = False  # 本场已经回到挑战页
        self.cleared = 0
        self.deaf_left = 0
        self.challenge_taps = 0
        self.settlement_taps = 0
        self.challenge_template = CHALLENGE
        self.fallback_after_return = fallback_after_return
        self.change_on_first_tap = change_on_first_tap


def found(template):
    return ActionResult.succeeded(dict(template=template, match=match(template), elapsed_seconds=0))


def match(template):
    return dict(x=0, y=0, width=20, height=20, confidence=.99, reference=[0, 0, 20, 20],
                center=[10, 10], template=template, threshold=.85, roi=[700, 790, 1220, 290])


class ScriptAction(Action):
    def __init__(self, name, device, calls):
        self.name, self.device, self.calls = name, device, calls

    def execute(self, context, arguments):
        self.calls.append((self.name, arguments))
        device = self.device
        if self.name == 'vision.wait_any':
            if SETTLEMENT not in arguments['templates']:  # 入口的确认：只找「挑战」
                if device.page == 'challenge' and device.challenge:
                    return found(device.challenge_template)
            elif device.page == 'settlement':
                if device.self_dismiss:
                    device.page, device.back = 'challenge', True
                return found(SETTLEMENT)
            elif device.page == 'battle' and device.stuck != 'battle':
                device.page = 'settlement'
                return found(SETTLEMENT)
            elif device.page == 'challenge' and device.back:
                return found(device.challenge_template)
            return ActionResult.failed('none of the templates matched before timeout', category='not_matched')
        if self.name == 'input.tap_match':
            if arguments['match']['template'] in {CHALLENGE, CHALLENGE_FALLBACK}:
                if device.change_on_first_tap:
                    device.change_on_first_tap = False
                    device.challenge_template = CHALLENGE_FALLBACK
                    return ActionResult.failed('template match is no longer present', category='vision')
                if arguments['match']['template'] != device.challenge_template:
                    return ActionResult.failed('template match is no longer present', category='vision')
                device.challenge_taps += 1
                device.page, device.back, device.cleared, device.deaf_left = 'battle', False, 0, device.deaf_taps
            else:
                device.settlement_taps += 1
                if device.deaf_left > 0:  # 游戏还没开始响应结算页的点击
                    device.deaf_left -= 1
                else:
                    device.cleared += 1
                    device.back = device.cleared >= device.waves
                    device.page = 'challenge' if device.back else 'settlement'
                    if device.back and device.fallback_after_return:
                        device.challenge_template = CHALLENGE_FALLBACK
                    if device.stuck == device.cleared:
                        device.page = 'unknown'
        if self.name == 'core.assert' and not arguments['value']:
            return ActionResult.failed(str(arguments.get('message', 'workflow assertion failed')), category='assertion')
        # Sleep / save-frame outputs have no required fields. The test records all inputs.
        return ActionResult.succeeded({})


def run(device, rounds=1, monkeypatch=None):
    if monkeypatch is not None:
        # 两次识别之间的 0.5 秒不必真等。
        monkeypatch.setattr(WorkflowEngine, '_sleep', lambda self, seconds, deadline, cancel: None)
    registry, calls = ActionRegistry(), []
    for spec in build_action_registry(ROOT / 'plugins/actions').specs():
        registry.register(ActionSpec(spec.definition, ScriptAction(spec.name, device, calls)))
    spec = WorkflowLoader(ROOT / 'workflows', registry, project_root=ROOT).load('oni_drill')
    return WorkflowEngine(spec, registry, Context(), {'运行轮数': rounds}).run(), calls


def taps(calls, template):
    return [args for name, args in calls if name == 'input.tap_match' and args['match']['template'] == template]


def test_each_round_taps_challenge_then_keeps_tapping_until_the_page_is_back(monkeypatch):
    device = Device(waves=2, deaf_taps=2)
    result, calls = run(device, rounds=2, monkeypatch=monkeypatch)
    assert result.status.value == 'succeeded'
    assert device.challenge_taps == 2 and device.settlement_taps == 8
    # 开打前要确认按钮消失；结算时游戏可能还不响应点击，所以识别到就点、不校验消失，靠循环重点。
    assert all(args['verify_gone'] and args['revalidate'] for args in taps(calls, CHALLENGE))
    assert all(not args['revalidate'] and not args['verify_gone'] for args in taps(calls, SETTLEMENT))
    # 一次识别只管一次点击：点的是上一步刚认出来的位置，点完等一小会儿再看，中间没有第二次识别。
    assert {name for name, _ in calls} == {'vision.wait_any', 'input.tap_match', 'core.sleep'}
    for index, (name, args) in enumerate(calls):
        if name == 'input.tap_match' and args['match']['template'] == SETTLEMENT:
            assert calls[index - 1][0] == 'vision.wait_any', '点的是上一步刚认出来的位置'
            assert calls[index + 1][0] == 'core.sleep' and calls[index + 1][1]['seconds'] <= 0.5


def test_stops_without_tapping_when_the_challenge_button_never_shows():
    device = Device(challenge=False)
    result, calls = run(device)
    assert result.status.value == 'failed'
    assert 'oni-drill-start-failed.png' in result.error
    assert not any(name == 'input.tap_match' for name, _ in calls)
    assert [args['name'] for name, args in calls if name == 'core.save_frame'] == ['oni-drill-start-failed.png']
    waits = [args for name, args in calls if name == 'vision.wait_any']
    assert len(waits) == 3
    assert all(args['timeout_seconds'] == 5 for args in waits)


def test_next_round_uses_the_current_challenge_variant(monkeypatch):
    device = Device(fallback_after_return=True)
    result, calls = run(device, rounds=2, monkeypatch=monkeypatch)
    assert result.status.value == 'succeeded'
    assert len(taps(calls, CHALLENGE)) == len(taps(calls, CHALLENGE_FALLBACK)) == 1
    assert device.challenge_taps == device.settlement_taps == 2


def test_opening_retry_reacquires_match_before_tapping_again(monkeypatch):
    device = Device(change_on_first_tap=True)
    result, calls = run(device, monkeypatch=monkeypatch)
    assert result.status.value == 'succeeded'
    assert [name for name, _ in calls[:4]] == ['vision.wait_any', 'input.tap_match'] * 2
    assert len(taps(calls, CHALLENGE)) == len(taps(calls, CHALLENGE_FALLBACK)) == 1
    assert device.challenge_taps == device.settlement_taps == 1


def test_unknown_screen_saves_a_frame_before_stopping(monkeypatch):
    device = Device(stuck='battle')
    result, calls = run(device, monkeypatch=monkeypatch)
    assert result.status.value == 'failed'
    names = [name for name, _ in calls]
    assert names.count('core.save_frame') == 1 and names.count('core.assert') == 1
    assert names.index('core.save_frame') < names.index('core.assert')
    assert next(args for name, args in calls if name == 'core.save_frame')['name'] == 'oni-drill-unknown.png'
    # 失败原因要原样报出来：不能被外层重试换成「等不到挑战按钮」。
    assert 'oni-drill-unknown.png' in result.error
    assert device.challenge_taps == 1 and not taps(calls, SETTLEMENT)
    # 一场十几秒；连着一分钟认不出画面就该停，而不是让人体力耗尽后干等。
    assert next(args for name, args in calls if name == 'vision.wait_any' and SETTLEMENT in args['templates'])['timeout_seconds'] <= 60


def test_screen_going_dark_after_a_tap_stops_instead_of_tapping_a_stale_match(monkeypatch):
    device = Device(waves=2, stuck=1)
    result, calls = run(device, monkeypatch=monkeypatch)
    assert result.status.value == 'failed'
    assert 'oni-drill-unknown.png' in result.error
    assert device.challenge_taps == 1 and len(taps(calls, SETTLEMENT)) == 1


def test_settlement_dismissing_itself_does_not_abort_the_round(monkeypatch):
    device = Device(self_dismiss=True)
    result, calls = run(device, monkeypatch=monkeypatch)
    assert result.status.value == 'succeeded'
    # 提示已经翻页，这一下点在挑战页底部的空地上，无害。
    assert device.challenge_taps == 1 and len(taps(calls, SETTLEMENT)) == 1
    assert not any(name == 'core.save_frame' for name, _ in calls)


def document():
    return parse_document(WORKFLOW_FILE.read_text(encoding='utf-8'), path=WORKFLOW_FILE.name)


def node(document_, node_id):
    return next(item for item in document_['nodes'] if item['id'] == node_id)


def test_document_loops_until_the_look_sees_the_challenge_button():
    document_ = document()
    loop = node(document_, 'repeat_until_1')
    match_ref = {'ref': 'nodes.task_3.output.template'}
    assert loop['condition'] == {'or': [{'eq': [match_ref, template]} for template in (CHALLENGE, CHALLENGE_FALLBACK)]}
    branch = node(document_, 'branch_1')
    assert branch['conditions'] == [{'or': [{'eq': [match_ref, template]} for template in (SETTLEMENT, SETTLEMENT_V2)]}]
    assert [item['type'] for item in branch['decorators']] == ['force_success'], '认出的是「挑战」时没有分支命中，也算成功'
    # 游戏最慢要过几秒才开始响应结算页的点击：循环次数 × 间隔要撑得住一场结算。
    assert loop['max_iterations'] * node(document_, 'task_7')['params']['seconds'] >= 20
    # 识别（task_3）与读它的节点（branch_1）必须留在同一个顺序节点里，兜底 selector 包在整个循环外面：
    # 多分支 selector 里的任务输出，外面的节点读不到（校验器按「任务失败就没有输出」判定）。
    parent = {edge['to']['node']: edge['from']['node'] for edge in document_['edges'] if edge['to']['pin'] == 'in'}
    assert parent['sequence_5'] == parent['repeat_until_1'] == 'selector_1'
    assert parent['task_3'] == parent['branch_1'] == 'sequence_4' and parent['sequence_4'] == 'repeat_until_1'


def test_document_reads_the_prompt_and_the_challenge_button_from_one_strip():
    look = node(document(), 'task_3')['params']
    assert look['templates'] == [CHALLENGE, SETTLEMENT, SETTLEMENT_V2, CHALLENGE_FALLBACK]
    x, y, width, height = look['roi']
    # 「点击屏幕继续」在真帧上占 826–1095 × 1014–1064，入场时还上浮到 y≈963；「挑战」两字占 1696–1838 × 880–952。
    assert x < 826 and 1095 < x + width and y < 963 and 1064 < y + height
    assert x < 1696 and 1838 < x + width and y < 880 and 952 < y + height
    # 战斗画面上这三张图最高 0.28，提示入场闪动时 0.74–0.80，稳定后不低于 0.86。
    assert look['threshold'] == 0.85


def test_document_bounds_the_challenge_button_measured_on_a_real_frame():
    wait = node(document(), 'task_1')['params']
    # 完整「挑战」在前，只含「挑」的备用图在后（按钮角标压住右半边时还有一张能命中）。
    assert [path.rsplit('/', 1)[1] for path in wait['templates']] == ['oni-drill-challenge.png', 'oni-drill-challenge-tiao.png']
    x, y, width, height = wait['roi']
    assert x < 1696 and 1838 < x + width and y < 880 and 952 < y + height, '「挑战」两字在真帧上占 1696–1838 × 880–952'


def test_document_references_only_existing_templates():
    paths = set(re.findall(r'assets/templates/[^\s\[\],]+\.png', WORKFLOW_FILE.read_text(encoding='utf-8')))
    assert paths
    assert [path for path in sorted(paths) if not (ROOT / path).is_file()] == []


def test_round_count_input_drives_the_repeat_decorator():
    document_ = document()
    edge = next(item for item in document_['edges'] if item['from']['node'] == 'var__inputs__运行轮数')
    assert (edge['to']['node'], edge['to']['pin']) == ('sequence_2', 'decorators.0.count')
    assert node(document_, 'sequence_2')['decorators'][0]['type'] == 'repeat'
