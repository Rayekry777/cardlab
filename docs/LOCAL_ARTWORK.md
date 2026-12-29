# 导入本地 NBA 实物卡图

每条记录对应 2025–26 Topps Chrome Basketball 的一个具体版别、一面实物。可先导入背面，再补正面。普通 Base 的卡号、球员和球队使用 299 张官方清单核验，特卡和平行卡使用本季 Hobby 版别及对应子集清单核验。只采用同款实拍。来源标题、正面构图或文件名有歧义时，对照同张卡背的卡号、版别标记和印刷代码。

在图片目录内建立 `cards.json`，并填入实际文件和来源。以下格式使用 Cooper Flagg 的普通版背面作例子。

```json
{
  "schemaVersion": 1,
  "productId": "topps-chrome-basketball-2025-26-hobby",
  "cards": [
    {
      "number": "251",
      "name": "Cooper Flagg",
      "team": "Dallas Mavericks",
      "variantId": "base",
      "side": "back",
      "file": "251-back.jpg",
      "source": "https://hollywoodcollectibles.com/products/cooper-flagg-2025-2026-topps-chrome-rc-251",
      "reviewNote": "同一商品的正背实拍，背面显示 Chrome、#251、Dallas Mavericks 和 CMP121527。"
    }
  ]
}
```

`side` 可取 `front` 或 `back`。两面可以来自不同的实物摄影者，分别留存可复查的 HTTPS 来源或实体收藏记录。已做裁边、透视、方向或色偏校正时，`file` 指向校正图，同时把原始实拍的相对路径填入 `originalFile`。可分别用 `sha256`、`originalSha256` 校验两份字节。保留摄影者水印。

```powershell
python -m pipeline private-gallery --input "D:/NBA-scans" --dry-run
python -m pipeline private-gallery --input "D:/NBA-scans"
python -m pipeline gallery
python -m pipeline art-quality
npm run data:faces
npm run gallery:pilot
```

## 全库统一出图

全量出图默认只暂存。样卡与共享依赖可通过上述命令启用，正式分批切换见[卡面画质工作流](CARD_ART_QUALITY.md)。

首次运行本地出图前，安装 `requirements-optional.txt` 中的 OpenCV 和 NumPy，以及 `requirements.txt` 中的 Pillow。浏览、开包和普通前端构建都可以离线使用已出图的文件。

```powershell
npm run data:quality
```

1. 每次先核对在用原图的哈希、版别、面别和检验依据。按原图方向和色彩配置解码。只在边缘小范围内寻找残边，检测到紧邻边缘的残线时从原图再试一次。倾斜、露桌面时优先使用四角标记。保留源文件。
2. 实物正面做有限的明暗校正。已记录强反光的图额外压低局部亮斑，保持缺陷标记。白底统计背面按纸张区域平衡照明。按等比例观察时的边缘清晰度调节锐化力度。网页的动态镭射层独立渲染。
3. 三档成品分别为 250 × 350、600 × 840、1000 × 1400，横卡互换宽高。放大检视默认使用印刷预览，点「查看原图」对照。有效短边取自裁边后、缩放前的像素。即使输出为 1000 像素，低于 750 的来源仍会被拦截。
4. 复查三档文件的哈希、编码、方向和解码尺寸。损坏的缓存会重新生成，错误的源文件会中止更新。每次复查检视图的边缘、清晰度和亮斑，结合在用图的检验依据分为通过、待复核、待返工。相同输入可复用缓存，追加 `-- --force` 强制全量重做。

## 复核与返工

用浏览器打开本地 `var/cardlab/renders/all/index.html`。可按卡号、球员、版别、面别或缺陷筛选。点卡片查看源图与印刷预览，点击大图可检查原尺寸细节。抽查四角、脸、球衣、卡名、签字、印号和背面文字。强反光和水印记录不能通过人工按钮放行。自动检测可能把印刷细框看成残边，也可能漏掉环境倒影。

- 残边可用「标记四角」，按左上、右上、右下、左下点选原图。每个点距对应角最多为各轴的 6.5%。导入后会按原图哈希记录四角、重出三档并要求复核。更大范围的取景问题应从原始实拍重新校正。
- 能确认的疑似问题需写明核对结果，再选择「复核通过」或「退回重做」。关闭页面前点「导出复核结果」。导入只接受与当前渲染版本一致的决定。更换照片、四角或渲染流程后，对应决定自动失效。
- 有支架遮挡、水印覆盖、严重失焦或高光丢失细节时，按上面的导入办法用同版实拍替换，重新检查。对照已核验原图可以修复的区域可走下方局部修复流程。

```powershell
npm run data:review -- "$HOME/Downloads/cardlab-review.json" --staged
npm run data:quality:strict
```

导入复核文件会自动重跑质检。暂存批次的逐面记录在 `var/cardlab/renders/all/report.json`，缺图单列于 `missing`。普通本地预览保留未通过的卡面以便比较。执行 `npm run build:quality` 会在构建前严格检查全部本地在用图以及全部基础卡双面覆盖，仍有待复核、返工或基础卡缺面时停止。公开版继续单独检查逐面授权。

运行 `npm run data:coverage` 可用相同的 5,000 个种子重新开包，统计匹配所抽版别的正面图张数、四张均有图的包数和最常缺图的版别。资料卡中的基础卡参考缩图单独处理。脚本不会写入玩家的收藏。

导入器保存原图和展示图、生成每面最多 240 × 300 的缩略图，并按「产品、版别、卡号、正反面」关联。相同记录可重复导入。同一面的新照片若要取代旧照片，在新记录里填入 `replacesSha256`，值为当前展示图的哈希。批次中的身份或图像校验失败时保留原有索引。默认开发和本地构建读取这些文件。

## 带原图的 AI 局部修复

先裁切、透视和校色。只有在同款实拍仍有可修复的局部反光、污点或底纸破损时才做补绘。遮罩使用与校正图同尺寸的黑白 PNG，白色仅覆盖可编辑区域。保护人脸、统计、签名、卡号、限量编号和水印。无法从同款实拍确认的内容留待第二份实拍。

现有离线图像管线支持 `python -m pipeline prepare --generate restoration`。准备输入时提供同款扫描与 `editableMaskPath`，按该图源许可配置模型处理。此命令运行独立识别和修复复核，并将遮罩外每个像素从扫描原图复制回来。浏览收藏室或开包不调用模型。

对已有本地实物图，可以用外部图片编辑工具生成候选，然后走同一套像素保护检查。第一条命令生成编辑图与透明遮罩。把编辑器返回的同视野候选交给第二条命令。

```powershell
python -m pipeline repair-card --scan front.webp --mask editable.png --out edit/
python -m pipeline repair-card --scan front.webp --mask editable.png --candidate edit-result.png --out repaired.png
```

裁切范围发生变化时先重新对齐候选。合成后逐处核对材质纹路、印刷边缘和衔接，再将 `repaired.png` 和同一张遮罩导入。检视器提供「对照修复前」，在同一位置来回切换。

本地导入修复图时仍用 `file` 保存修复前的校正扫描，并增加这三个字段。

```json
{
  "treatment": "ai-restored",
  "restoredFile": "251-front-repair.png",
  "editableMaskFile": "251-front-mask.png"
}
```

导入器逐像素复查保护区，保存原始照片、校正扫描、遮罩和修复结果。收藏检视可查看「AI 修复」标记和源图。来源清晰且可直接展示的照片使用默认 `original`。

## 查看素材缺口

`gallery` 更新逐卡 CSV。筛选 `frontStatus` 或 `backStatus` 为 `missing` 即为该面缺图清单，两列可独立筛选。优先补「有真实正面、缺实物背面」的卡。每面只有一个真实出处时，AI 修复仍对应同一份实拍。命令另列真实正背覆盖数、AI 修复数与公开授权数。公开构建读取经逐面授权的素材索引。在本机打开 `docs/nba-base-artwork.csv` 查看清单。参见[公开素材导入](NBA_ARTWORK.md)。
