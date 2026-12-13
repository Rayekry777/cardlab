# Cloudflare Pages 与 R2 部署

公开 NBA 站点使用 `npm run build:public` 构建，核查 299 张可公开展示的基础卡面。普通 `npm run build` 仅供本地预览。见[素材交付说明](NBA_ARTWORK.md)。

公开站点包含单屏开包和同屏收藏室。公开构建会核对每张普通基础卡的来源、版别与原图哈希，只复制使用范围已确认的卡面、缩略图及指定的公共资源。本地实拍、两套宣传册图片和私有来源索引均从发布包中剔除。当前公开基础卡覆盖为 0/299，尚未部署。

`npm run deploy:check` 运行静态检查，`npm run build:public` 在通过后生成公开的 `build/`。线下验证使用 `npm run build`，这个目录可能包含私有素材。手动 Pages 工作流会在上传前重新运行公开构建。

首页使用随站打包的版本化 Hobby 数据与官方规则模拟。下方 R2 路径用于另外发布的通用数据包，`static/data/current.json` 描述其发布状态。

R2 对象键保留 `data/` 前缀：

```text
data/current.json
data/releases/2026-11-reviewed/dataset.json
data/releases/2026-11-reviewed/assets/<sha256>.png
data/releases/2026-11-reviewed/assets/<sha256>.jpeg
data/releases/2026-11-reviewed/assets/<sha256>.webp
```

`functions/data/[[path]].ts` 只读取上述公开命名空间，不接受远端 URL，也不代理外部图片。`/data/catalog.json` 和 `/data/products/nba-visual-preview.json` 是本地样板的静态资源，不经过 R2。缺失真实发布对象或绑定时返回 `404`，R2 暂时不可用时返回 `503`，不会把 HTML 当作数据集返回。仅允许 `GET`、`HEAD`。

| 对象               | 响应策略                                              |
| ------------------ | ----------------------------------------------------- |
| `current.json`     | `Cache-Control: no-cache, max-age=0, must-revalidate` |
| 版本化数据集和图片 | `Cache-Control: public, max-age=31536000, immutable`  |
| 缺失、错误响应     | `Cache-Control: no-store`                             |

路由按路径设置 JSON/PNG/JPEG/WebP MIME，设置 `nosniff`，返回 R2 `httpEtag`，处理 `If-None-Match` 的 `304`，并用 R2 `head()` 实现无响应体的 `HEAD`。接口为同源读取，不发送 `Access-Control-Allow-Origin: *`。无需为私有桶开启公开访问或设置浏览器跨域访问规则。R2 接口见 [Workers API reference](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)。

## 一次性配置

1. 在自己的 Cloudflare 账号中创建 Pages 项目及专用私有 R2 桶。生产与预览建议分别使用独立桶。给 CI 配置实际的 `CLOUDFLARE_ACCOUNT_ID`、最小必要权限的 `CLOUDFLARE_API_TOKEN` 和 `CLOUDFLARE_PAGES_PROJECT`。R2 写入权限只交给受保护的发布任务，页面运行时通过绑定读取，不需要浏览器密钥。
2. 安装并锁定项目使用的 Wrangler 4：`npm install --save-dev wrangler@4`。上传器在 `--apply` 时通过 Node 直接运行本地 `wrangler/bin/wrangler.js`，不拼接 Shell 字符串。之后将依赖锁文件一并提交；普通构建与上传预演无需云端密钥。
3. 将 `wrangler.toml` 的 R2 绑定填为实际桶名；不要原样使用下面的占位值：

```toml
[[r2_buckets]]
binding = "CARDLAB_ASSETS"
bucket_name = "YOUR_PRIVATE_PRODUCTION_BUCKET"

[[env.preview.r2_buckets]]
binding = "CARDLAB_ASSETS"
bucket_name = "YOUR_PRIVATE_PREVIEW_BUCKET"
```

Wrangler 配置用于部署时是配置来源，修改前应与现有 Pages 项目设置核对。绑定名称必须为 `CARDLAB_ASSETS`。也可在 Pages 项目 `Settings > Bindings > Add > R2 bucket` 中配置同名绑定并重新部署，但要确保 Wrangler 配置与控制台一致。参见 [Pages bindings](https://developers.cloudflare.com/pages/functions/bindings/) 和 [Wrangler configuration](https://developers.cloudflare.com/pages/functions/wrangler-configuration/)。

## 构建和本地检查

```powershell
npm ci
npm run check
npm test
npm run build
python -m unittest discover -s tests/pipeline -v

# 包含 Pages Function 的本地模拟；只使用 Wrangler 本地存储。
npx wrangler pages dev build --r2=CARDLAB_ASSETS
```

Vite 的 `npm run dev`/`preview` 只验证静态应用，不执行 Pages Functions。Wrangler 默认本地 R2 中没有真实清单，因此真实数据接口返回 `404` 属于预期。可在隔离的本地测试桶中放入经过检查的测试文件；不要给本地绑定设置 `remote = true`。本地模拟说明见 [Pages R2 bindings](https://developers.cloudflare.com/pages/functions/bindings/)。

## 发布真实数据

先按照 [离线管线说明](../pipeline/README.md) 完成来源许可、证据导入、图片完整解码、身份核验与独立复核、规则覆盖和 `build/publish`。管线的 `publish` 只原子更新本地文件，不执行云端写入。使用私有持久化目录保存 SQLite、原图和审计快照；**只上传其中的 `public/data`**，不能上传 `var/cardlab` 根目录。

```powershell
# 只验证并打印计划；默认行为也是 --dry-run。
node scripts/upload-data.mjs --bucket YOUR_PRIVATE_PRODUCTION_BUCKET --data-dir C:/CardLab/private/data/public/data --dry-run

# 在配置真实云端凭据且已批准发布后执行。
node scripts/upload-data.mjs --bucket YOUR_PRIVATE_PRODUCTION_BUCKET --data-dir C:/CardLab/private/data/public/data --apply
```

替换示例中的桶名为实际小写名称。上传器拒绝符号链接、目录联接、路径逃逸、未知文件和没有数据集声明的图片；校验当前清单中的数据集摘要，以及所有保留版本的数据集图片 URL、文件名摘要和实际文件摘要。外部图片 URL 无法通过校验。默认预演只做本地检查，不启动 Wrangler，也不访问网络。

`--apply` 需要目标桶的对象**读取和写入**权限。全部本地检查成功后，上传器先通过 `wrangler r2 object get --remote` 读取每个不可变远端对象并计算实际 SHA-256，远端字节不会输出到日志，临时下载文件会被清理。远端同摘要对象直接保留；任何同路径不同摘要都在第一个 PUT 前阻断，须换一个全新版本。只有 Wrangler 明确返回指定键不存在时才视为缺失；认证、网络或无法识别的错误全部阻断。完整预检通过后，顺序上传缺失对象，最后上传 `data/current.json`。

每次上传前重验文件，切换当前清单前再次重验全部文件。上传失败或检测到本地修改时，停止后续操作，不上传清单；已经成功的版本对象可以保留以供重试。云端清单 PUT 的结果若因网络中断不确定，应先检查线上清单，再决定重试。上传工具不是来源授权审核的替代品。

**生产桶只能由一个受控发布任务写入。** 所有数据写入口（含回滚）必须使用 `cloudflare-r2-production` 并发组，且 `cancel-in-progress: false`；操作期间禁止从另一台机器、其他仓库或控制台并发上传，也不能并发修改本地管线目录。Wrangler 的 GET 预检与 PUT 之间存在时间间隔，预检不能替代服务端原子条件写；单写者是本工具的使用约束。若需要多个独立发布者，应先改用支持原子 `If-None-Match: *` 的 [R2 S3 条件写接口](https://developers.cloudflare.com/r2/api/s3/conditional-operations/)。

版本一经构建就不能复用。不要手动修改、覆盖或删除已经公开的版本目录；旧页面和已有开封记录仍可能引用旧资源。Wrangler 的底层写操作为 `r2 object put <bucket>/data/... --remote --file <file> --content-type <type> --cache-control <policy>`，见 [R2 Wrangler commands](https://developers.cloudflare.com/r2/reference/wrangler-commands/)。

## 上线站点与域名

素材已满足公共发布条件、数据接口绑定准备完成后，先检查再发布构建产物：

```powershell
npm run deploy:check
npx wrangler pages deploy build --project-name YOUR_PAGES_PROJECT --branch main
```

从仓库根目录执行，保留 `functions/`，让 Wrangler 同时打包 Pages Function。CI 中该步骤应排在检查、测试与构建之后。先在获准公开的预览项目验证开包台 `/`、创作室 `/studio/` 和材质校样 `/proof/`、静态 JSON、缺失的真实清单 `404`、发布后的清单/图片、`HEAD` 和 `304`。当前本地 `current.json` 是 `mode: unpublished` 静态响应；未放置静态清单且桶中也缺失时才返回 `404`。不要给 `/data/current.json` 配置强制长缓存的 Cache Rule。

在 Pages 项目 `Custom domains > Set up a domain` 关联自己拥有的域名；子域名按控制台要求指向项目的 `*.pages.dev`，根域名按 Cloudflare 要求配置区域与名称服务器。应先关联 Pages 域名，再配置所需 DNS。域名访问仍由 Pages 处理 `/data/`，无需额外 R2 公网域名。参见 [Pages custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/)。

## CI 集成与回滚

站点部署工作流只在公共素材检查通过后部署代码和静态资源；当前真实宣传样卡会阻断该检查。月度数据工作流默认关闭；只有已配置持久化私有存储、来源许可、AI 服务与生产环境后，才启用真实更新。

现有月更工作流已经包含条件触发的 Node 24、`npm ci` 和 R2 同步步骤。设置 `CARDLAB_MONTHLY_ENABLED=true` 后，默认运行配置预演；仅 `CARDLAB_MONTHLY_MODE=publish` 运行完整离线更新。该模式要求显式配置持久化的 `CARDLAB_MONTHLY_RUNNER`、`CARDLAB_MONTHLY_DATA_DIR`、`CARDLAB_MONTHLY_CONFIG` 和 `CARDLAB_SOURCE_REGISTRY`。另设 `CARDLAB_R2_UPLOAD_ENABLED=true`、实际 `CARDLAB_R2_BUCKET`、`CLOUDFLARE_ACCOUNT_ID` 与读写权限的 `CLOUDFLARE_API_TOKEN` 后，本地更新成功才会执行以下两步。未启用 R2 时只保留本地成功版本。

```yaml
- name: Validate cloud publication plan
  run: node scripts/upload-data.mjs --bucket "$CARDLAB_R2_BUCKET" --data-dir "$CARDLAB_DATA_DIR/public/data" --dry-run
- name: Publish reviewed immutable data and switch current pointer last
  run: node scripts/upload-data.mjs --bucket "$CARDLAB_R2_BUCKET" --data-dir "$CARDLAB_DATA_DIR/public/data" --apply
```

需要回滚时，先对指定的数据集执行 `rollback --dry-run`、`rollback`，让它重新检查该版本和当前来源许可，再对更新后的 `public/data` 执行上传预演及 `--apply`。回滚只切换清单；保留已有不可变资源。版本不满足当前授权时，回滚也会被管线阻止。

来源注册表、原图审计库、AI 提示与原始响应、API 密钥始终留在离线任务的私有存储和环境变量中。不要使用 `PUBLIC_` 或 `VITE_` 前缀注入服务密钥，也不要将这些私有审计资料复制到 `static/`、`build/` 或 R2 公开数据前缀。`static/previews/` 中的本地样卡是明确标记的私有视觉测试输入，构建包含它们，因此整个构建受公共部署检查限制。站点正常请求仅访问自身静态路径。
