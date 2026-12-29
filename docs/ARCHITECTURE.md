# AutoFlow Studio 架构与开发约定

2026-12-28 · 基于 `96a58660` 加本地工作区。已提取资源地址、资源操作和脚本命令构造；服务入口保持不变。未特别说明的行号对应初始审计快照。

## 运行视图

```mermaid
flowchart TD
  UI[脚本工作台 / 计划任务] -->|StudioApi| Bridge[preload]
  Bridge -->|IPC| Main[Electron main]
  Main --> Files[ScriptFiles / ProjectResources]
  Files --> Disk[(scripts / assets)]
  Main --> RS[RuntimeService]
  RS -->|命令行 + stdin| CLI[script_cli]
  CLI --> Sup[Supervisor]
  Sup -->|ScriptJob| Worker[worker / TaskRunner]
  Worker --> SDK[可信脚本 / Game SDK]
  SDK --> IO[设备 / 视觉 / 回放]
  Worker --> Events[(运行事件)]
  Events --> RS
  MCP[MCP stdio] --> Tools[script_tools / 审批 / ProjectFiles]
  Tools --> Disk
  Cloud[社区 Worker] --> Shared[desktop shared 社区契约与图鉴]
  Cloud --> DB[(D1)]
```

箭头表示调用、数据传递或构建依赖。脚本运行不读取本地归档。

### 一次执行的边界

1. `desktop/src/renderer/features/overview/scripts.ts:805` 提交 `{name, hash, instances, inputs}`。`task-schedule.ts:86–118` 另管错过时间、忙碌、版本变化和实例在线判断；两者共享调用，不共享触发策略。
2. `desktop/src/shared/contracts.ts:556,662` 区分 `StudioApi` 与扩展接口 `OnmyojiDesktopApi`。`preload/preload.ts:53` 调用 `scripts:run`，`main/main.ts:613–616,922–923` 路由并组装服务。渲染层不直接管理文件或子进程。
3. `main/core/scriptCommand.ts` 只构造运行和回放的参数数组，保留实例顺序、源哈希和 `--inputs -`。`main/runtimeService.ts` 以项目为工作目录，将输入以 JSON 写入 stdin，管理事件与取消文件、进程和超时。事件按实例读取，实时图像有独立通道。回放另走 `--replay`。
4. `src/oooonmyoji/__main__.py` 进入 `script_cli.py`。`autoflow.runtime.supervisor` 检查实例并投递任务；应用的 `runtime/worker.py` 注入桌面任务执行器。`autoflow.runtime.scripts` 和 `autoflow.runtime.script_modules` 加载本机代码；静态检查不等于运行隔离，只运行可信脚本。
5. MCP 是另一条编辑入口。`mcp/__main__.py:12–21` 注册 `script_tools`。专用保存工具在审批前记录最近存在的父目录及其设备号和文件编号，审批后取得项目锁，复核目录身份，再创建路径、锁文件、比较版本并写回。父目录消失、同名重建或原缺失层级发生变化会返回 `file_changed`。

## 目录、责任和数据归属

| 目录 | 责任与边界 |
| --- | --- |
| `scripts/`、`assets/`、`config/` | 用户任务、共享模块、模板和配置；磁盘源文件是版本比较依据，草稿不是最终版本。不要把本机配置当测试夹具。 |
| `../autoflow-device-sdk/autoflow/` | 脚本 API、设备驱动、通用视觉识别、任务调度与执行。应用直接导入，见[迁移说明](autoflow-core.md)。 |
| `src/oooonmyoji/sdk/`、`runtime/` | 编写辅助、CPU OCR 回放、桌面预览、奖励统计和工作进程适配。 |
| `vision/`、`souls/`、`tools/`（Python 包内） | 游戏识别、缩略图、御魂领域及专用工具；仓库根 `tools/` 是另一处本机工具缓存。 |
| `desktop/src/{main,preload,shared,renderer}` | 主进程、桥接、共享契约与渲染层。`ProjectResources` 管理项目资源。 |
| `desktop/public/`、`desktop/scripts/` | 独立页面与主题，构建、打包和验证脚本。`vite.config.mts:19–65` 注册多页面和发布清单，不能只按首页依赖判断可删文件。 |
| `integrations/soul-community/` | Worker 路由、认证和 D1 数据；`src/index.ts:1–5,45,91–143` 直接使用桌面共享规则及目录数据，SQL 迁移由该工程管理。 |
| `tests/`、`desktop/tests/` | Python 运行与契约、桌面编译产物测试。 |

## 模块边界与开发约定

- **桌面单实例**：主进程在 `whenReady` 前申请 Electron 单实例锁，作用范围是同一用户数据目录，不按项目根分别启动。第二次启动只请求激活首实例的主窗口或初始化窗口，不切换项目、不执行传入参数。启动期间合并请求，等窗口准备好再显示；退出清理期间忽略激活。该限制不针对模拟器、设备或同一应用内的独立窗口。旧版本和外部写者不受保护，布局存储本身仍无多写者版本协调。
- 项目资源服务委托 `desktop/src/main/core/resourceUrl.ts` 编解码资源地址。越界编码返回空字符串，解析失败返回 `undefined`；图标优先查归档，再回退源路径。保存队列与历史不共享。
- `renderer/features/overview/asset-operations.ts` 负责并行读取图片和目录、操作后刷新、通知重定向及错误分流。`script-browser.ts` 保留选择、树状态、DOM 绑定和绘制，`mountScriptBrowser`、`mountScripts` 入口不变。手动与计划触发策略保持独立。
- Python `runtime/supervisor.py` 在同一把锁内执行准入、任务构造、入队与分组登记。部分入队失败会请求取消已提交任务。
- **功能模块改名**：`core/pythonModuleRewrite.ts` 预读扫描范围内的 Python 文件，遇到读取失败或非法 UTF-8 会停止，即使文件与改名无关。仅支持能转换为导入路径的模块，命中引用的文件及新内容均不能超过 2 MB。保留 BOM 和各行换行符。`scriptFiles.ts` 按固定顺序锁定源、目标与命中的引用者，准备临时内容，移动前复核版本，逐文件替换前再次比对原始字节。出现错误时按提示区分未移动、已移动但引用中断和更新完成后清理失败。先核对磁盘、导入、草稿与计划，不自动回滚或重试。
- **脚本写入互斥**：桌面 `ScriptFiles` 写操作和 MCP 脚本树写入先在项目根独占创建 `.scripts-write.lock` 目录。忙时立即拒绝，同项目不同脚本也会互斥。审批等待不持锁。原逐文件锁在项目锁内获取，异步回收完成后才释放项目锁。不要自动删除残锁或重试。升级时应同时更新两端，并避免与旧版本并行写入。
- **目录移动**：`moveWithImports` 复用模块写入流程，复核源目录身份和已有子锁，映射内部文件到新路径，内部临时内容暂存于脚本根，外部引用者持逐文件锁。识别到导入且目标不能转换为包路径时拒绝移动。无可识别引用的普通文件夹仍可使用空格。旧目录本身无法转换为包路径时不做导入重写。
- **移动后的界面核对**：`overview/scripts.ts` 对已知目标检查草稿与计划；`script-move.ts` 只在移动成功返回后重定向，异常时不解析错误文本推断提交状态。无论移动或重定向是否报错，独立尝试读回当前文档和刷新目录。旧路径不可读或无法安全接收新版本时，保留编辑内容并标记冲突。不要直接重试；先另存重要内容，核对新旧路径、导入及草稿，再核对计划。计划保存报错时界面路径可能与持久化路径不同，按下述规则核对后再启用。
- **计划重定向核对**：路径重定向保存报错时，`task-schedule.ts` 仅暂停受影响的活动计划。未确认的新路径仅留在当前会话；其他计划写入仍序列化最近确认的旧路径。用户明确重新启用时才单独写入新路径，保存或确认失败时继续暂停。到期检查使用请求快照，并在每次异步等待后核对计划仍活动、路径与哈希未变；查询设备后重读脚本版本。每次应用重启仍要求显式启用。
- **连续移动和重新启用**：例如 A → B → C 两次保存均未确认，其他计划保存时仍写 A，明确重新启用并保存成功才提交 C。每次启用或活动路径变更都更新会话内的检查标记。即使路径变回原值或计划暂停后又启用，先前检查也不能派发。标记不写入存储，不撤销已经发出的请求。
- **调度器卸载**：停止计时器不能结束已在等待的检查。`tick` 在末尾重绘和整表保存前再次检查是否已卸载，避免旧快照覆盖后续会话的修改。不取消已发出的运行请求，也不撤回已经提交给主进程的写入。
- **布局存储**：主进程 `main/core/layoutStore.ts` 保存计划、主题和窗口设置等共用的字符串表。读取仍允许回退默认值；写前只有文件不存在才按空表创建。遇到读取错误、非法 UTF-8、损坏的 JSON、非对象或非字符串值时保留原件，放弃本次写入。此时设置可能无法保存，不自动修复或重试。正常写入独占创建同目录临时文件，写完关闭后替换。失败只尝试清理本次创建的临时文件；清理失败或崩溃可能留下临时文件。该流程不保证断电耐久，也不能防止多个写者用旧快照覆盖新值。
- **剩余边界**：逐文件替换不保证跨文件原子性。按行匹配无法覆盖所有 Python 语法或动态导入。旧客户端和外部编辑器仍可能在最后复核后写入。中途出错应先核对实际目录、导入、草稿与计划，尤其是已移动但引用未更新完的情况。
- 保留现有 Python `snake_case`、TS 主进程 `camelCase` 和功能文件 `kebab-case`；IPC 名、CLI 参数、事件字段及持久化键不随内部改名。用已有 `contentPaths`、脚本命名和 SDK 校验工具，不新建通用杂物层。
- 在 I/O 边界保留原异常及上下文，按现有协议转换失败；区分版本冲突、忙碌、取消和设备异常。不得把写入失败当成功、自动重试真实触控或记录敏感输入。不同语言通过同一组契约样例校验，不增加跨进程依赖来消除几行重复。
- 修改共享模块时查静态导入、延迟加载、动态脚本、模板、测试输出、打包清单和外部调用方。涉及格式、兼容入口或迁移先确认；测试不可因入口变更被移除。

## 验证入口

CI 见 `.github/workflows/ci.yml:12–48`：Windows Python 3.12 运行 `ruff check .`、`python -m mypy src`、`python -m pytest -q`；桌面 Node 22 按锁文件安装后执行 `npm run typecheck`、`npm test`、`npm run build`。Python 不是安装包（`pyproject.toml:1`）。钩子还有暂存文件检查和可选自动格式化，不要将自动修复当作只读审计。

社区使用桌面 `tsc -p integrations/soul-community --noEmit`（从仓库根指定编译器）。桌面构建成功不代表发行包、实机或云部署已验收。
