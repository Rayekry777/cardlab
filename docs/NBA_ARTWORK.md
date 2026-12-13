# NBA 卡图与展示范围

CardLab 的 2025–26 Topps Chrome Basketball Hobby 基础清单共有 299 张。每个版别的正面和背面分别核对卡号、球员、球队和版式。卡图与卡片身份分开保存，同一版别获得可用图片后，收藏室就能按身份显示对应卡面。

## 文件与用途

| 文件                                | 用途                                                                                                                                                                                   |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/data/nba-private-art.json` | 本地预览使用的宣传图索引，来自 [Blaster 销售册](https://www.blowoutcards.net/images/ss/25tpchrBKbls.pdf) 和 [Hobby/Jumbo 销售册](https://www.blowoutcards.net/images/ss/25tpchrBK.pdf) |
| `src/lib/data/nba-local-art.json`   | 本机导入的实物图片和图源索引，由 [本地导入工具](LOCAL_ARTWORK.md) 生成，Git 忽略                                                                                                       |
| `src/lib/data/nba-public-art.json`  | 已核对展示范围的公开卡图                                                                                                                                                               |
| `docs/nba-base-artwork.csv`         | `python -m pipeline gallery` 生成的基础卡逐面清单                                                                                                                                      |
| `docs/nba-art-quality.json`         | `python -m pipeline art-quality` 生成的来源、像素尺寸与逐面复核结果                                                                                                                    |

## 本机素材检查

1. 按 [官方清单](https://cdn.shopify.com/s/files/1/0739/2015/1805/files/2025-26_Topps_Chrome_Basketball_Checklist_1.pdf?v=1787931110) 核对版别和卡号。普通版、银折、棱镜折与带印号的平行版分开登记。
2. 关闭动态反光，逐张检查四角、姓名、球衣、签字和印号。若卡图过小、遮挡严重或高光覆盖文字，应换用可核验的同版图源。
3. 运行 `npm run data:quality` 检查预览图，运行 `npm run data:visuals` 统计当前清单及 5,000 包固定样本。报告将原图、模拟平行折、系列模板和缺图分列。
4. 只有采集方式有依据、短边至少 750 像素且经目检确认可读的扫描件才计入达标扫描。程序生成的图层、遮罩和模拟印号均不会作为原图证据。

## 公开构建

1. 在本地来源登记中记录授权方、使用依据、来源主机和许可范围。确认授权涵盖公开展示与生成缩略图后填写 `publicWebDisplay` 和可核查的 `permissionReference`。外部识卡权限单独记录。
2. 按 [管线说明](../pipeline/README.md) 导入和审核图片。正背面分别登记来源，按 `productId`、`variantId`、`number` 和 `side` 匹配。
3. 使用 `python -m pipeline --sources <来源登记文件> gallery` 生成公开清单。执行 `npm run deploy:check` 和 `npm run build:public`。构建要求 299 张基础卡正面均有可核查的公开依据。
4. 仅部署通过公开检查的输出。个人图库、本地演示截图、普通构建和管理端均应留在本机。详见 [部署指南](DEPLOYMENT.md)。
