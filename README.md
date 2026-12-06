<div align="center">
  <img src="./public/echo-drill.svg" alt="EchoDrill Logo" width="84" height="84" />
  <h1>EchoDrill</h1>
  <p>极简深色风格的英语听力精听与错词强化桌面应用</p>
  <p>
    <img src="https://img.shields.io/badge/Electron-35-47848F?logo=electron&logoColor=white" alt="Electron 35" />
    <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white" alt="Tailwind CSS 4" />
    <img src="https://img.shields.io/badge/SQLite-sql.js-003B57?logo=sqlite&logoColor=white" alt="SQLite" />
  </p>
</div>

---

## 简介

**EchoDrill** 是一款基于 Electron + React + TypeScript 构建的桌面端英语听力训练工作室。应用采用无边框深色极简界面，将 **LLM 语义切词与出题**、**在线/本地神经语音合成（TTS）** 以及 **本地错词强化库** 结合在一起，形成「精听标记 → 造句强化 → 实战模考」的完整听力训练闭环。

## 核心功能

### 1. 三大训练模式
- **读句模式（Reading Mode）**：粘贴任意英文材料或由 AI 按主题与 CEFR 难度一键生成单句/短对话；LLM 自动切分语义单元（单词与词组）并生成中文释义，精听后点击标记未听清的词组即可加入错词强化库。支持 `W:` / `M:` 前缀自动区分男女声线。
- **造句模式（Synthesis Mode）**：围绕本地错词与词组库，由 LLM 动态生成全新语境的例句进行听辨强化。支持自适应/指定难度、目标题量与随机多声线池训练，持续追踪每个词条的熟练度（Accuracy）与连对次数（Streak）。
- **实战模式（Exam Mode）**：还原真实英语听力考试体验，支持短对话、长对话、独白及套卷混合（使用 `$` 分隔节次，支持 `W:` / `M:` 角色标注）。内置 AI 一键生成多场景听力稿与配套选择题（含答案、中文解析与原文依据），支持原文格式整理、题目编辑、音频律动球、实时字幕开关与停顿时间调节。

### 2. 灵活的 LLM 后端
- **本地 Ollama**：默认连接 `http://127.0.0.1:11434`（默认模型 `qwen2.5:7b`），支持在界面内查看在线状态、一键启停服务，以及退出应用时自动停止以释放显存。
- **OpenAI 兼容 API**：支持接入任意 OpenAI 协议的云端或本地推理服务，自由配置 `Base URL`、`API Key` 与模型名称。
- **自定义提示词**：可在设置中修改「读句生成」「实战生成」「造句强化」「词组切分」「格式整理」5 套系统提示词，并支持单项或全部恢复默认。

### 3. 双引擎语音合成（TTS）
- **在线神经语音（Bing / Edge Neural TTS）**：开箱即用，内置主备自动回退、语速调节、HTTP 代理配置及本地音频缓存。
- **离线本地语音（Kokoro-ONNX）**：内置 28 个美式/英式英语高质量神经音色，支持应用内一键安装与管理（可选 PyPI / 清华镜像源、GitHub / Hugging Face / 自定义模型镜像及代理），支持 CPU 与 NVIDIA CUDA GPU 加速。
- **分角色声线分配**：可为默认旁白、`W:`（女声）、`M:`（男声）独立指定任意已启用引擎和音色。

### 4. 本地数据与高效交互
- **本地持久化**：错词强化库与语料记录基于 SQLite（`sql.js`）保存在系统应用数据目录，支持随时查看、筛选与管理词库。
- **快捷键与鼠标侧键**：全流程键盘操作，所有快捷键均可在设置中自定义，并支持绑定鼠标前进/后退侧键。
- **个性化设置**：支持界面缩放比例调节、交互提示音开关与音量控制；双击顶部模式标签可快速回到该模式初始界面（读句/实战模式保留原输入）。

## 默认快捷键

| 操作 | 默认按键 |
| --- | --- |
| 播放 / 暂停 | `Space` |
| 从头重播 | `Tab` |
| 确认并进入下一句 | `Enter` |
| 回退上一句 | `R` |
| 重播当前句 | `Ctrl + R` |
| 跳过当前句 | `K` |

> 可在「设置 → 快捷键」中重新录制任意按键组合，包括鼠标侧键（`MouseBack` / `MouseForward`）。

## 环境要求

- **Node.js**：推荐 v20 及以上（附带 `npm`）
- **LLM（二选一）**：
  - 本地运行：安装 [Ollama](https://ollama.com/) 并拉取模型（如 `ollama pull qwen2.5:7b`）
  - 云端/远程：准备任意 OpenAI 兼容 API Key
- **本地 Kokoro TTS（可选）**：如需启用离线 Kokoro 语音，系统需具备 Python 环境，其余依赖与模型可在应用「设置 → 语音」中一键安装。

## 快速开始

### 1. 克隆并安装依赖

```bash
git clone https://github.com/JF137575/echo-drill.git
cd echo-drill
npm install
```

### 2. 构建并启动

```bash
npm start
```

`npm start` 会自动编译 Electron 主进程与 Vite 渲染层并启动桌面应用。

### 实验性离线功能

在「设置 → 实验性功能」中可单独开启本地读句解析，并按需安装 ECDICT 英汉词库和 OPUS-MT 英译中模型。离线词库用于读句、字幕和强化库。本地读句默认使用规则切词，揭示原句后可核对候选义、翻译整句，或主动调用已配置的本机 Ollama 确认语境义。语音仍使用当前配置的音色。

离线词库未命中时会自动向有道查询单词，可在同一栏目关闭。该栏目显示资源下载进度，并提供离线词库、翻译模型的卸载入口。「语音与音效」中可卸载 Kokoro。

词库来自 [ECDICT](https://github.com/skywind3000/ECDICT)，翻译使用 [OPUS-MT 的量化 ONNX 版本](https://huggingface.co/Xenova/opus-mt-en-zh)。Linux 手动安装依赖时，可用 `ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm install` 只安装应用所需的 CPU 运行时。

### 快捷启动脚本

- **Linux**：
  ```bash
  ./launch.sh
  ```
  自动检查依赖并按需增量构建后启动 Electron。

- **Windows**：
  首次运行请先执行 `npm install`。启动脚本会构建当前代码后再打开应用。
  ```bat
  launch.bat
  ```

## 常用脚本

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动 Vite 前端开发服务器 |
| `npm run build:electron` | 编译 Electron 主进程与预加载脚本，并复制 `kokoroWorker.py` |
| `npm run build:renderer` | 使用 Vite 构建渲染层静态资源 |
| `npm run build` | 依次执行主进程与渲染层构建 |
| `npm start` | 构建并启动 Electron 桌面应用 |

## 项目结构

```text
echo-drill/
├── electron/                 # Electron 主进程与本地能力
│   ├── main.ts               # 窗口管理、IPC 注册与 Ollama 进程管理
│   ├── preload.ts            # 上下文隔离预加载桥接（window.echoAPI）
│   ├── db.ts                 # sql.js 本地 SQLite 错词库与语料存储
│   ├── settings.ts           # 本地配置读写与版本迁移
│   ├── displayZoom.ts        # 窗口显示缩放配置
│   ├── llm/                  # LLM 接入、提示词、切词、造句、出题与格式整理
│   └── tts/                  # TTS 管理器（CnBing / Edge Neural / Kokoro 本地工作进程）
├── src/                      # React 渲染层界面
│   ├── App.tsx               # 应用主框架与模式路由
│   ├── components/           # 读句、造句、实战、词库抽屉、设置弹窗、音频律动球等组件
│   ├── utils/                # 音效引擎、快捷键匹配、鼠标侧键监听、题干解析等工具
│   └── types/                # 前端共享 TypeScript 类型定义
├── public/                   # 应用图标等静态资源
├── launch.sh                 # Linux 快捷启动脚本
├── launch.bat                # Windows 快捷启动脚本
└── package.json
```

## 数据存储位置

应用配置（`settings.json`）、本地数据库（`echo-drill.sqlite`）、TTS 音频缓存（`tts-cache/`）以及 Kokoro 本地运行环境（`kokoro/`）均存储在 Electron 的 `userData` 目录中：

- **Linux**：`~/.config/echo-drill/`
- **Windows**：`%APPDATA%\echo-drill\`
- **macOS**：`~/Library/Application Support/echo-drill/`
