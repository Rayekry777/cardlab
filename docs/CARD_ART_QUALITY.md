# CardLab 卡面画质工作流

先在本机用 24 个版别的正背面建立对照，确认构图、文字和工艺，再按系列启用经过验证的图源。图像文件、校样、任务回执与签核记录留在本机。换图沿用原版别 ID，已有收藏、模拟印号和开包记录不随图像改变。

## 在收藏室查看差异

1. 打开[收藏室](http://127.0.0.1:5281/#collection)，搜索 `#16`。依次查看银折、负片、金折与金波浪折。金折和金波浪折共享金色，后者应有固定在印刷面上的波纹。关闭动态反光后依然可以分辨。
2. 鼠标移到卡上或按 Tab 聚焦。触屏按住约 280 毫秒查看反光，松手结束，轻点打开检视。滑动列表时预览退出。整页最多 24 张，只有当前卡响应，打开检视后列表停止动态展示。
3. 单卡内拖动看高光，翻面看背文。用「放大正面」或「放大卡背」查看细节。有高清母版时可以切换「标准」。点「查看原图」比对来源，平行模拟可用「查看参考图」。原图不叠加实时光。缩放后可拖动或双指平移，按 Esc 逐层返回。
4. 用 `#251` 棱镜版对照关光后仍在的彩光。它已拍进素材，程序限制二次反光。带「待换源」「实拍反光」或「宣传参考」的单面只供对照。有同版原片时，`VS-3` 可见独立的黑白肖像与蓝衣运球构图，`#127` 异图为站姿持球。没有同版依据的签名栏和背文保留待补提示。
5. 在「画质与设置」切换自动或手动档位。先用正视角检查肤色、卡边、标志和小字，再倾斜检查折射。减弱动态时可用静态画面继续核对内容。

## 本机图像生产

使用 Node.js 22.17 以上、Python 3.11 以上以及本机 Chrome。导入流程见[本机卡图](LOCAL_ARTWORK.md)。本仓库不随附私人图库或模型权重。首次准备或更换原件后在仓库根目录运行以下命令。

```powershell
npm ci
python -m pip install -r requirements.txt -r requirements-optional.txt
python -m pipeline art-quality
npm run data:faces
npm run gallery:pilot -- --weights var/models/u2netp.onnx
npm run qa:bundles -- --pilot
npm run gallery:stage -- --weights var/models/u2netp.onnx --workers 8
npm run qa:bundles -- --all
npm run dev -- --port 5281 --strictPort
```

- 没有已验证的本地 U2NetP 权重时去掉 `--weights` 及路径。程序可复用已有图源遮罩或有效缓存。缺少必要遮罩时先修复输入。运行过程中不下载模型。U2NetP 使用 320 像素输入，输出在母版坐标中细化，仍需检查球衣边缘、手指和头发。
- `gallery:pilot` 仅启用样卡关联的原件。同底图衍生版会一起读取更新。正背面、共享依赖、资料卡的计数口径不同。换索引后重新启动开发服务器。
- `gallery:stage` 和旧的 `data:thumbnails`、`data:masters`、`data:quality` 只写暂存结果。标准图、三档预览、母版及遮罩按同一裁切坐标制备。低清来源放大不会产生可核实的新细节。
- 打开 `var/cardlab/renders/all/index.html` 逐图查看印刷问题。在导出复核记录后用 `npm run data:review -- "文件路径.json" --staged` 导入。角点、图源或配方改变后须重新生成并验证，检查裁切和蒙版后再签核。

### 从原片重新取景

先核对同版同面、人物动作、商标、卡号和实物印刷标识。在本机准备校正清单，再运行 `node scripts/intake-native.mjs var/qa/acquire/selected.json`。工具只在本机 Chrome 内解码，在 `var/cardlab/intake/` 下生成清单与原片副本。检查输出图片，再按[私有图库说明](LOCAL_ARTWORK.md)预检并导入。此步骤不授予公开展示权，也不会写入复核结论。

清单为 JSON 数组。每项填写 `face`（如 `base:127/front`）、`rawPath`（限 `var/qa` 或 `var/research`）、`rawSha256`、当前的 `displaySha256`（缺图时用 null）、原片 `width` 与 `height`、`sourcePage`、`note` 和 `safeToReuse`。仅选入已核对且将最后一项设为 true 的原片。`corners` 按成片左上、右上、右下、左下依次填写原片像素坐标。复用同一原片须填写 `registration` 的内点数 `inliers`、误差 `rms` 与覆盖率 `coverage`。新图源填写 `replacement: true` 及 `originalImageUrl`。可按需设置分通道白平衡 `gainRGB`、箔面色度压缩起点 `foilChromaKnee` 或亮度局部对比度 `localContrast`，默认均不启用。

校正按相对两边中较短的一边取样。候选原生短边须达到 750 像素，裁切后的有效短边仍须通过印刷检查。仅在原面缺失或已判需升级时，可以显式填写 `referenceOnly: true`，并在说明中加入 `Reference only`，保存 600 至 749 像素的临时参考。系统保留实际尺寸和待换源标记，批量启用时排除该面。

## 逐面复核

保持开发服务运行。在另一终端执行以下操作。使用其他端口时同步修改环境变量。浏览器回归依赖开发模式中的本机复核服务。

```powershell
$env:CARDLAB_URL='http://127.0.0.1:5281'
npm run qa:pilot
npm run qa:all-faces
npm run qa:matrix
npm run qa:agent
npm run qa:batch
```

| 本机产物                                           | 检查内容                                                      |
| -------------------------------------------------- | ------------------------------------------------------------- |
| `var/qa/pilot/index.html`                          | 四组工艺盲测、24 版 48 面当前图与可用的历史基线，点击图片放大 |
| `var/cardlab/audit/report.md`                      | 分系列图源、解码、印刷问题、人工进度                          |
| `var/cardlab/audit/faces.csv` 和 `references.csv`  | 逐面来源、补图优先级、同版检索线索                            |
| `var/qa/render-bundles/all.html`                   | 暂存图的尺寸、方向、配方、文件摘要、印刷状态和几何一致性      |
| `var/qa/optical-regression/`                       | 关光、正视、左右 15°、回正及 4 组对照                         |
| `var/qa/pair-proof/results.json`                   | 逐对关光截图差异，按最大 RGB 通道差超过 8/255 的像素占比计算  |
| `var/qa/all-faces/results.json`                    | 浏览器逐面检查图像解码、方向、布局和非空画面，异常附分组截图  |
| `var/cardlab/audit/batch-A.json` 至 `batch-E.json` | 可用来源、影响面、排除原因与批次阻断项                        |

在[管理后台](http://127.0.0.1:5281/studio/?tab=admin)点「逐面复核 · 载入全量清单」。按样卡顺序检查，记录复核人和处理意见，返工时注明错误部位。检查人物、动作、卡号、版别、签名和背文时须使用同版同面依据。参考链接只用于检索。临时展版通过仅代表标记、可读性和构图符合要求。实物还原、人工签核和公开授权分别统计。

样卡中有问题的来源可作为反例留档。人工检视要对照左右角度、横版方向和背文，尤其注意色散没有吞没文字、遮罩没有误切手臂。像素差能识别重复画面，无法证明同版实物动态或色差达标。复核结论绑定单面指纹。签核后运行 `npm run data:faces` 和 `npm run qa:batch` 刷新清单。修改相关图像或渲染代码后重跑完整回归。

## 按系列切换与恢复

| 批次 | 内容                      | 版别数 |
| ---- | ------------------------- | -----: |
| A    | 基础卡及平行工艺          |  7,475 |
| B    | 有实拍线索的 9 个特卡系列 |  1,900 |
| C    | 缺同版实拍的 9 个特卡系列 |    286 |
| D    | 异图                      |    350 |
| E    | 6 个签名系列              |  2,190 |

`npm run qa:batch -- A --strict` 刷新现役图源与签核并检查 A 批。流程要求 48 面有效签核、同一版本的浏览器和解码报告、暂存完整性检查通过。缺少合格原件的批次保留占位。检查报告中的 `excluded` 和 `affected`，确认本批可以更新后，再执行 `npm run gallery:batch -- A`。B 至 E 同理。批次仅采纳通过印刷和遮罩检查的来源。切换后重启服务并重新检查受影响面和样卡。此操作仅改变本机图库。

多个批次共用同一轮证据时，可以运行 `npm run gallery:batch -- A B D`。它会依次验证每批资格，一次切换所有通过验证的资源。任一所选批次缺原件、证据过期或有文件校验错误都会中止整个切换。更新后重启开发服务，重新执行逐面与全库回归。样卡对照页显示每面的复核人、处理意见与参考限制。Codex 的 AI 目视复核只评价屏幕展示，不计为人工实物校色。

激活中断时先停止其他生产进程，核对磁盘、印刷报告和来源。下一次显式激活会先处理未完成的切换。发现视觉回归时将受影响面退回，按原件记录重做，重新通过检查后再启用。撤权图源应同时从素材清单和本地缓存移除。避免清空浏览器存储，玩家收藏和工程保存在当前站点。

## AI 局部精修

在创作室展开「AI 辅助制卡 · API / Agent」。已有图可以选择局部精修，选框外保留原稿。管理工程正背面仅允许局部修复。应优先换源解决遮挡、水印和高光丢失，禁止根据猜测添加签名、真实编号或统计。

- **本机 Agent** 负责调度已有工具。导出 `.cltask`，在相同浏览器站点的原工程导入 `.clresult`。无需部署本地大模型。旧任务缺少编辑范围或工程已变更时重新导出。
- **已有图像 API** 通过 `npm run ai:bridge` 配对。仅在服务商已设不可超支的硬上限、尚有额度且允许外发时启用。参照 `.env.example` 设置对应通道的 `PREPAID_ONLY`、`ALLOWANCE` 和 `MAX_REQUESTS`。后台和创作室使用同一份余额时填写相同周期标识，默认上限为 0。请求计数无法查询服务商实时余额。超时或扣费结果不明时先对账。
- **采纳** 前比较当前稿、原始候选、校正稿、差异图以及 100% 和 200% 的局部。比例不同会保留完整边缘。候选可保留原稿或应用后撤销。编辑结果仍需单独检查。详细参数见[双通道操作](CARDLAB_1_1.md)。

## 验证边界

```powershell
npm run verify
node --test tests/quality/batch-gate.test.mjs
npm run test:e2e
npm run test:replay
npm run qa:soak -- --strict
npm run qa:soak -- --mobile --strict
npm run qa:soak -- --mobile --reduced --strict
npm run qa:summary
npm run data:quality:strict
npm run qa:faces
npm run deploy:check
```

运行 `qa:summary` 后，打开 `var/qa/acceptance.md` 汇总查看浏览器证据、印刷结果、批次和压力测试。

压力脚本默认三轮，每轮开 20 包、快速聚焦 24 张、检视 30 张。查看 `var/qa/showcase/soak-*.json` 的帧间隔、长帧、画布和监听器。建议桌面 P95 ≤20 毫秒，移动 P95 ≤33.3 毫秒。浏览器触屏模拟不能代替手机实机。固定印刷色块的 ΔE00、真实光变和持续发热表现需要单独校准。

严格图源检查会阻止缺图、模拟、待复核或返工项通过。公开构建还要求独立的逐面白名单和 299 张获准使用的基础正面。常规本机构建含本机素材，不能直接作为公开包。
