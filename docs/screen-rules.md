# 用画面规则编写组队脚本

从 [御魂队长](../workflows/subflows/御魂组队_队长_稳定版.owf) 开始。画布里每轮执行恢复房间、等待满队、挑战、结算四步。选择恢复或结算节点，在详情栏展开「画面规则」。箭头调整匹配顺序，列表顶部优先。每次处理完只重新观察当前阶段允许的画面。

## 画面库

默认库为 [party.json](../assets/screens/party.json)。每个键是脚本引用的画面名。条目中的 `name` 是识别器输出的状态名，同一张规则表内必须唯一。御魂和觉醒各自引用不同的奖励模板组，识别结果都叫 `reward`。

新增库时，在 `assets/screens/` 放置一个 JSON 对象，将节点的 `catalog` 填为文件名去掉扩展名。模板路径相对项目根目录，`roi` 依次是参考分辨率下的左、上、宽、高。用 `template` 指定单图，或用 `templates` 指定多个可替代的外观。更换模板时先核实截图分辨率和识别区域。

## 结算示例

```owf
  node settle task 领取奖励并回房
    at: [1320, 640]
    action: screen.run_rules
    params:
      rules:
        - screen: souls_reward
          operation: page
        - screen: reinvite
          operation: tap
          optional_before: checkbox
        - screen: room
          operation: done
      require_seen: souls_reward
      state_timeout_seconds: 180
      max_iterations: 48
    decorator timeout
      seconds: 300
```

| 操作 | 行为 |
| --- | --- |
| `tap` | 复核目标后点击，等待按钮消失。可用 `optional_before` 先点一个存在时才需要处理的目标。 |
| `page` | 点击后等 0.4 秒重新观察，允许连续多页使用相同模板。 |
| `wait` | 不点击，等 0.4 秒后重新观察。 |
| `done` | 结束当前节点，输出 `state` 和 `iterations`。 |

`require_seen` 只在本次节点执行内有效。看到指定画面之前，所有完成规则都不参与识别。队长清理启动残留和战后结算使用两个节点，前者不会给后者提供完成凭据。队员在循环外先清理残留，再等待新一场奖励。

## 操作与失败处理

- `screen.tap` 等待指定目标、复核并点击。配置 `success_screen` 后还会确认下一画面。已确认按钮消失但下一画面没出现时，直接报告失败，避免重复点击。
- `party.ensure_team` 按两人或三人队形等待空位消失，并复核房间。昵称不全或重复时等待手动入队。自动邀请只点击 OCR 唯一匹配的完整好友昵称。
- `state_timeout_seconds` 限制单次等待可识别画面的时间。超时返回 `not_matched`。节点的 `timeout` 装饰器约束整个阶段，包括点击、重试和等待。日志中的「画面规则」记录命中画面、操作和迭代序号。
- `max_iterations` 限制处理次数，含终点观察。规则表必须有完成规则。耗尽上限仍未到达终点返回 `iteration_limit`。普通 `state_machine` 节点声明终点时同样处理，未声明终点时仍支持定次执行。
- 遇到库中没有的弹窗，规则会等待至超时并报告候选画面。需要自动恢复时，先为该弹窗准备可验证的模板，再在适用阶段添加优先规则。

## 离线验证

在项目根目录运行 `.venv/Scripts/python.exe -m pytest tests/test_screen_rules.py tests/test_souls_party_workflows.py tests/test_state_machine.py`。测试覆盖合成帧上的 OpenCV 识别与点击、组队画面序列、补邀分支和状态机预算。真实设备仍需检查画面缩放、帧延迟和好友列表 OCR。
