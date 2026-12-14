# git 一张图（5 层 + 5 条命令 + 3 个事故）

> 读完这张图，你就不需要每次推代码都问 AI 了。
> 本机 git 在 `%USERPROFILE%\MinGit\cmd\git.exe`（`git` 命令不在系统 PATH）。

## 一张图：代码存在哪 5 个地方

```
你正在改的文件            git add             git commit            git push
   (工作区)   ────────▶   (暂存区)   ────────▶  (本地仓库)  ────────▶  (远程仓库)
   磁盘上的字        "这次要提交什么"       "正式留档"          Gitee / GitHub

                                        git push 之外的另一条线：
                                        本地仓库 ──▶ 部署（Cloudflare 静态托管）
                                        （这个项目里：build.py → make-deploy.py → 拖 zip）
```

| 层 | 是什么 | 在哪个命令后变 |
|---|---|---|
| 工作区 | 你编辑器里正在改的文件 | 每次保存 |
| 暂存区 | "下次提交要包含哪些改动" | `git add` |
| 本地仓库 | 已经留档的提交（带作者/时间/说明） | `git commit` |
| 远程仓库 | 别人能访问的副本（Gitee/GitHub） | `git push` |
| 部署 | 用户实际打开的网址 | 本项目靠拖 zip，**不是 git** |

**关键**：改文件 ≠ 提交 ≠ 推送。三件事是三个独立动作。

## 5 条命令（本项目常用）

```powershell
cd projects\time-mate
$git = "$env:USERPROFILE\MinGit\cmd\git.exe"   # 之后都用 & $git

& $git status                    # 我现在改了啥？有没有没提交的
& $git add -A                    # 把改动都放进暂存区
& $git commit -F 说明文件.txt     # 正式留档（⚠️ 多行说明别用 -m，PowerShell 会失败）
& $git push origin main          # 推到 Gitee（主仓库）
& $git push github gh-snapshot:main   # 推公开快照到 GitHub
```

## 3 个事故（都真踩过）

| 事故 | 原因 | 怎么发现 / 怎么救 |
|---|---|---|
| 改了代码以为发布，其实没提交 | 只保存了文件，没 `commit`/`push` | `git status` 看有没有未提交；`git log` 看提交在不在 |
| `git commit -m "多行..."` 直接报错 | PowerShell 里多行 `-m` 必失败 | 把说明写进 txt，用 `git commit -F 文件.txt` |
| 推错仓库 / 名字对不上 | 远程地址和实际仓库名不一致（如 `Mimemate` vs `timemate`） | `git remote -v` 看地址；`git remote set-url github <正确地址>` 改回 |

## 本项目两个远程，别搞混

| 名字 | 指向 | 作用 |
|---|---|---|
| `origin` | `https://gitee.com/Nightship/timemate.git` | **主仓库**（完整 156 提交历史） |
| `github` | `https://github.com/harpoon-nightship/timemate.git` | **公开镜像**（只放一条干净快照 `gh-snapshot`） |

更新公开镜像的固定流程（写成 `tools\刷新GitHub.bat` 后一键）：

```powershell
& $git checkout gh-snapshot
& $git merge --squash main
& $git commit -m "快照更新"
& $git push github gh-snapshot:main
& $git checkout main
```
