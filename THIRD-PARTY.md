# 版权与许可说明

这份文件讲清楚三件事：**你自己的代码**归谁、**打包进来的第三方东西**有什么约束、**要公开发布时**该做什么和绝对不能带什么。

> 我不是律师，下面是基于各项目实际声明的许可证整理的事实 + 通行做法。真要商用或涉及纠纷，请咨询专业人士。

---

## 1. 你自己的代码

`src/`、`build.py`、`serve.ps1`、`ocr/recognize.py`、`ocr/server.py`、`ocr/make_sample.py`、`ocr/evaluate.py`、
`tests/smoke.js`、各 `.bat`、以及构建产物 `TimeMate.html` —— 这些是本项目的代码，按根目录的 [LICENSE](LICENSE) 授权（默认给的是 **MIT**）。

**关于"AI 帮忙写的代码算谁的"**：法律上这块还没有统一结论。美国版权局的口径是"完全由机器生成、没有人类作者的内容不受版权保护"；
国内也有法院（如深圳南山法院"Dreamwriter"案）认定**有人类智力投入**的 AI 辅助作品可以构成作品。
你这个项目是你出的需求、做的取舍、定的结构，我的角色更接近工具 —— 实践上按"这是你的项目"处理即可，不需要给我署名。
如果你想换许可证（比如换成带专利条款的 Apache-2.0，和下面那些依赖保持一致），改根目录 `LICENSE` 的内容和 README 里的说明就行。

---

## 2. 打包进来的第三方东西

### 2.1 Python 依赖（在 `ocr/vendor/`，约 250 MB）

这些是把 RapidOCR 及其依赖**直接装进项目目录**得到的，方便你换电脑也能跑。许可证都是从各包自己的元数据里读出来的：

| 包 | 许可证 | 性质 |
| --- | --- | --- |
| rapidocr-onnxruntime | **Apache-2.0** | 宽松 |
| onnxruntime | MIT | 宽松 |
| opencv-python | Apache-2.0 | 宽松 |
| numpy | BSD-3-Clause（内含 0BSD/MIT/Zlib/CC0 片段） | 宽松 |
| pillow | MIT-CMU (HPND) | 宽松 |
| protobuf | BSD-3-Clause | 宽松 |
| shapely | BSD-3-Clause | 宽松 |
| pyclipper | MIT | 宽松 |
| PyYAML | MIT | 宽松 |
| six | MIT | 宽松 |
| flatbuffers | Apache-2.0 | 宽松 |
| packaging | Apache-2.0 或 BSD-2-Clause | 宽松 |
| colorama | BSD | 宽松 |
| tqdm | **MPL-2.0** 与 MIT | 弱著佐权（见下） |

**关键结论：没有任何 GPL / AGPL 依赖**，所以它们不会"传染"到你的代码、不要求你把项目开源。

两个需要注意的点：

- **Apache-2.0 的署名义务**：分发时必须保留版权与许可声明。好消息是这些包的声明**已经随包存在**（`ocr/vendor/<包名>.dist-info/licenses/`），
  所以你什么都不用额外做 —— 但**不要为了给项目"瘦身"把这些 `dist-info` 或 `LICENSE` 文件删掉**，删了反而不合规。
- **tqdm 是 MPL-2.0**（文件级弱著佐权）：只要你不去修改 tqdm 自己的源码文件，用它、和它一起分发都没有额外义务。它在这里只是 RapidOCR 用来画进度条的，你没改过。

### 2.2 OCR 模型文件（`ocr/vendor/rapidocr_onnxruntime/models/`）

```
ch_PP-OCRv4_det_infer.onnx          4.5 MB   文本检测
ch_PP-OCRv4_rec_infer.onnx         10.4 MB   文字识别
ch_ppocr_mobile_v2.0_cls_infer.onnx 0.6 MB   方向分类
```

这是**唯一容易搞错的地方**：模型权重不是 RapidOCR 自己的，是百度 PaddleOCR 训练的，RapidOCR 只是转成了 ONNX 格式。
RapidOCR 官方 README 的 License 一节（原文）说：

> **Models.** The bundled and hosted OCR model files are derived from official PaddleOCR models.
> Copyright in the upstream model weights is held by Baidu and/or the respective PaddleOCR rights holders.
> The applicable upstream models are distributed under the **Apache License, Version 2.0**.
> Converted model artifacts, including ONNX representations produced by RapidOCR, are **redistributed under the same
> license terms**. RapidOCR does not claim ownership of the upstream model weights.

也就是：**上游模型是 Apache-2.0，转换后的 ONNX 也按同样条款再分发** —— 可以随项目一起分发，商用也可以，保留声明即可。
模型的具体来源与哈希见 RapidOCR 仓库的 `MODEL_LICENSES.md`。

### 2.3 打包后的 `TimeMate.html`

它是**单文件、零依赖**的：`<script src>` 0 个、没有任何 CDN 外链，里面只有本项目的代码 + 一个内联的 SVG 图标
（`http://www.w3.org/2000/svg` 只是 SVG 的命名空间，不是网络请求）。所以**这一个文件本身不夹带任何第三方代码**，你可以随便分发。

`dist/` 下另有 `manifest.webmanifest`、`sw.js`、`icon-192.png`、`icon-512.png`（PWA 用），都是本项目自己生成的，不涉及第三方图形素材。

---

## 3. 要公开发布（比如放 GitHub）时

### 必须删掉的东西

| 路径 | 为什么 |
| --- | --- |
| `ocr/samples/real_gdufe.png` | 你的**真实课表截图**：里面有你的姓名和学号水印、广东财经大学的校徽、强智系统的界面 |
| `ocr/samples/real_gdufe.expected.json` | 由上面那张图解析出来的课程数据（含选修课、教师姓名） |
| `ocr/samples/*_识别*` | 识别产物，是上面那张图的衍生物 |
| `docs/preview/ocr-real-gdufe.png` | 标注图，同样是你那张截图的副本 |

一条命令：

```powershell
Remove-Item ocr\samples\real_gdufe*, docs\preview\ocr-real-gdufe.png -Force
```

删掉之后 `python ocr\evaluate.py` 会自动跳过真实截图那一段，其余 8 个合成变体照常跑（它们都是程序画的，没有你的个人信息）。

其余 `ocr/samples/*_识别*`、`*_标注.png` 是程序生成的产物（同样是那 8 个合成图，没有个人信息），
留着当示例也行，嫌乱就删掉——`.gitignore` 里默认把这类生成物和 `real_gdufe*` 都排除了。
`docs/preview/*.png` 里除 `ocr-real-gdufe.png` 外都是 App 自己的界面截图，不含第三方内容。

### 建议做

- 保留根目录 `LICENSE` 和这份 `THIRD-PARTY.md`。
- **不要把 `ocr/vendor/`（250 MB）塞进 git**：它体积大、且是"能重新装回来的东西"。加一个 `.gitignore`：
  ```
  ocr/vendor/
  ocr/samples/real_gdufe*
  ocr/samples/*_识别*
  ```
  别人拿到仓库后，跑一次 `pip install rapidocr-onnxruntime onnxruntime pillow numpy` 就能用（或者用 `winocr.ps1` 那条零安装兜底路径）。
  如果你确实要连 vendor 一起分发，那就保留里面所有 `LICENSE` / `dist-info/licenses` 文件。
- 把「从教务系统导入」这类功能的说明写清楚：**支持它的导出格式**不等于**复制它的代码**。格式本身不受版权保护，但不要抄教务系统/强智的页面源码、图片、图标。

### 另外一件和版权无关但要留意的事

用脚本登录教务系统、批量抓取课表，可能违反学校或平台的使用规定（**这是使用条款问题，不是版权问题**）。
自己用的导入工具风险很低，但如果做成"输入学号密码自动抓"再公开，就同时涉及账号安全和校规，建议不要那么做 ——
现在这种"复制粘贴表格 / 截图识别"的方式不碰账号，是更稳的选择。

---

## 4. 一句话总结

- **代码**：你的，MIT，随便用，不用给我署名。
- **依赖与模型**：全是 Apache-2.0 / MIT / BSD（还有一个 MPL-2.0 的 tqdm），**没有 GPL/AGPL**，不要求你开源，分发时保留它们自带的 LICENSE 即可。
- **发布前**：把 `real_gdufe*`（含你姓名学号 + 校徽 + 强智界面）删掉，`ocr/vendor` 加进 `.gitignore`。
- **教务系统**：工具本身没问题，别碰账号密码那条线。
# 教务课表解析脚本（2026-11-18 接入）

`src/js/gdufe-export.js` 来自队友提供的 Dida 压缩包内 `Assets/gdufe_export.js`，保留原脚本内容。收到的文件没有附带明确的许可证说明。本项目新增的适配层位于 `dida-bridge.js`、`timetable-handoff.js` 和 `school-import.js`。

