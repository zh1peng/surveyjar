# SurveyJar · 本地问卷工具

<img src="../docs/public/logo.svg" width="96" height="96" alt="SurveyJar 标志">

当前版本：**0.1.0**。

在本机创建、导入和填写问卷，管理研究项目与批量作答，导出计分宽表。使用 Python 标准库、SQLite 和原生 HTML/CSS/JavaScript，无第三方依赖，无须安装 npm 或构建前端。

**[文档网站与图文使用指南 →](https://zh1peng.github.io/surveyjar/)**

## 启动

安装 Python 3.10 或更新版本，在 Windows 双击 `启动SurveyJar.cmd`，或在项目根目录运行：

```sh
python app/server.py
```

浏览器自动打开 http://127.0.0.1:8765 。关闭命令窗口即可停止服务。首次启动自动创建空数据库。

## 使用

1. 新建问卷，或导入 TXT、JSON、DOCX 后核对题目和计分规则。
2. 单独填写，或在「项目与批量填写」安排多份问卷的填写顺序。
3. 在「收集结果」预览并导出 CSV。

通用导入模板见 [examples](../examples/)，完整操作与计分说明见 [使用指南](../docs/usage.md)。演示题目只用于说明程序格式，不是经过验证的测量工具。专业量表的版本、使用授权及计分规则需自行核对。

## 打包和迁移

双击根目录的 `pack.cmd`。选 1 生成供分发的程序包，选 2 生成包含当前数据库的迁移包。ZIP 保存在 `packages/`。新电脑装好 Python 3.10 或更新版本后，把 ZIP 解压到新文件夹，再双击启动脚本。

| 目录 | 内容 |
| --- | --- |
| `app/` | 程序、网页和版本文件 |
| `data/` | 正式 SQLite 数据库及本地备份 |
| `local/` | 研究材料和笔记，按需单独复制 |
| `export/` | 已导出的结果，按需单独复制 |
| `packages/` | 打包脚本生成的 ZIP |
| `examples/`、`docs/`、`tests/` | 模板、文档和测试 |

手动迁移可以关闭程序后复制启动脚本、`app/` 和 `data/questionnaires.sqlite3`。如果两台电脑各自都有新作答，在目标电脑进入「收集结果 → 导入数据库」，从来源库选择项目和被试，合并到本机。
