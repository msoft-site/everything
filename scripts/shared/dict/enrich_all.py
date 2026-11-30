#!/usr/bin/env python3
"""
Enriches all app dictionaries with every remaining phrase, bullet, marketing copy,
and UI label found in the comprehensive audit.
"""
import os, json, glob

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../..'))
DICT_DIR = os.path.join(ROOT, 'scripts/shared/dict')

GLOBAL_PHRASES = {
    # Puter runtime and brandings
    "Powered by": "由本地驱动",
    "Powered by ": "由本地驱动 ",
    "Built on": "基于本地驱动",
    "Built on ": "基于本地驱动 ",
    "Powered by Puter": "由本地系统驱动",
    "Built on Puter": "基于本地存储驱动",
    "Puter": "系统",
    
    # Common words that may appear stand-alone
    "clients": "客户",
    "jobs": "工单",
    "quotes": "报价",
    "vehicles": "车辆",
    "issues": "故障",
    "parts": "配件",
    "children": "幼儿",
    "families": "家庭",
    "staff": "教职工",
    "matters": "案件",
    "contacts": "联系人",
    "bills": "账单",
    "task": "任务",
    "tasks": "任务",
    "properties": "房产",
    "tenants": "租客",
    "leases": "租约",
    "collection": "集合",
    "collections": "集合",
    "vcf": "vcf",
    "px": "像素 (px)",
    "in": "英寸 (in)",
    "Swing": "摇摆节拍",
    "inf": "无穷大",
    "Generate": "智能生成",
    "Alpha": "Alpha",
    "Beta": "Beta",
    "Console": "控制台",
    "History": "历史记录",
    "Ownership": "股权结构",
    "Fully diluted": "完全稀释",
    "Option pool": "期权激励池",
    "Capital raised": "已募资金额",
    "AssetDesk": "资产工作台",
    "Good morning": "早上好",
    "Monday": "星期一",
    "November": "十一月",
    "None yet": "暂无数据",
    "Nothing today": "今日暂无安排",
    "Nothing scheduled": "暂无排期计划",
    "All above thresholds": "全部处于阈值以上",
    "Nothing missing": "无缺货异常",
    "Start inspection": "开始车况检查",
    "Report issue": "上报故障",
    "Add your team": "添加您的团队",
    "Add your first client": "添加第一个客户",
    "Send your first quote": "发送第一份报价",
    "Get set up": "快速配置",
    "work order": "工单",
    "Collected in November": "十一月实收",
    "No charges posted yet": "暂无记账费用",
    "Everyone is paid up": "所有租客已付清",
    "Occupancy": "出租率",
    "Your school": "您的园所",
    "Kiosk": "自助签到机 (Kiosk)",
    "Log activity": "记录一日活动",
    "Children here": "今日在园幼儿",
    "Free and open source": "自由与开源软件",
    "Your hiring at a glance": "招聘进展概览",
    "Offers out": "已发录用通知",
    "Awaiting signature": "等待签署中",
    "Upcoming interviews": "近期面试",
    "Sheet": "工作表",
    "Records": "数据记录",
    "survey": "问卷调查",
    "DRC": "DRC",
    "Gerber": "Gerber",
    "KiCad": "KiCad",
    "LED": "LED",
    "OCR": "OCR",
    "Undo turn": "悔棋",
    "New game": "新对局",
    "PLAY AS": "扮演阵营",
    "pips": "点数",
    "Pass": "过牌",
    "Play": "出子",
    "On": "开启",
    "Off": "关闭",
    "Cookie": "Cookie",
    "HTTP": "HTTP",
    "WebSocket": "WebSocket",
    "Noto Sans": "思源黑体",
    "Calibri": "Calibri",
    "AaBbCcDdEe": "AaBbCcDdEe",
    "YouTube": "YouTube",
    "whiteboard": "思维白板",
    "Crazy": "疯狂构想",
    "ByLayer": "随层 (ByLayer)"
}

APP_SPECIFIC = {
    "api-client": {
        "Search clients, jobs, quotes...": "搜索客户、工单、报价...",
        "新建collection": "新建接口集合",
        "+ collection": "+ 接口集合",
        "New collection": "新建接口集合",
        "No collections yet": "暂无接口集合",
        "Collections group related requests so you can save, share and run them together": "集合将相关请求分组，便于集中保存、分享与执行",
        "Nothing logged yet. Requests you send and console.log output from scripts appear here.": "暂无日志记录。您发送的请求以及脚本的 console.log 输出将在此处显示。"
    },
    "field-service": {
        "Search clients, jobs, quotes...": "搜索客户、工单、报价...",
        "Search clients, jobs, quotes": "搜索客户、工单、报价",
        "Get set up": "快速配置",
        "Add your team": "添加您的团队",
        "Add your first client": "添加第一个客户",
        "Send your first quote": "发送第一份报价"
    },
    "fleet": {
        "Search vehicles, issues, parts...": "搜索车辆、故障、配件...",
        "Search vehicles, issues, parts": "搜索车辆、故障、配件",
        "Here is where your fleet stands today": "今日车队运行全景",
        "Start inspection": "开始车况检查",
        "Report issue": "上报故障"
    },
    "childcare": {
        "Search children, families, staff...": "搜索幼儿、家庭、教职工...",
        "Search children, families, staff": "搜索幼儿、家庭、教职工",
        "Your school": "您的园所",
        "Kiosk": "自助签到机 (Kiosk)",
        "Log activity": "记录一日活动",
        "Children here": "今日在园幼儿"
    },
    "legal": {
        "Search matters, contacts, bills...": "搜索案件、联系人、账单...",
        "Search matters, contacts, bills": "搜索案件、联系人、账单",
        "Add yourself as a firm user to track your hours and tasks": "将您自己添加为律所成员以记录工时与承办任务",
        "Add yourself as firm user to track your hours and tasks": "将您自己添加为律所成员以记录工时与承办任务",
        "Open firm users": "打开律所成员",
        "Today agenda": "今日日程",
        "Tasks due": "即将截止任务"
    },
    "property-management": {
        "Search properties, tenants, leases...": "搜索房产、租客、租约...",
        "Search properties, tenants, leases": "搜索房产、租客、租约",
        "work order": "工单",
        "Collected in November": "十一月实收",
        "No charges posted yet": "暂无记账费用",
        "Everyone is paid up": "所有租客已付清",
        "Occupancy": "出租率"
    },
    "contracts": {
        "Store contracts, get ahead of renewal deadlines, track who owes what to whom, and keep documents next to the people behind them": "归档合同、掌握到期节点、追踪权利义务，让文件与当事人紧密关联",
        "Everything lives in your own local storage": "所有数据完全保存在您的本地安全存储中",
        "Renewal and notice period tracking that warns you before deadlines": "续约与通知期预警，在截止日期前自动提醒",
        "Obligations extracted from contract text by AI, reviewed by you": "AI 从合同文本提取履约义务，由您审核确认",
        "Contacts connected to every agreement and document": "当事人与每份协议及文档紧密绑定"
    },
    "shifts": {
        "Add your first employee to start scheduling, or explore with sample data": "添加您的第一位员工以开始排班，或通过示例数据体验",
        "Load sample data": "加载示例数据",
        "Your team, your cloud": "您的团队，本地掌控",
        "Plan schedules, approve swaps, and track attendance": "规划排班轮次、审批换班调班并跟踪考勤",
        "Everything is stored locally": "所有数据均保存在本地存储"
    },
    "hiring": {
        "Interviews you schedule show up here with their calendar links": "您安排的面试将连同日程链接一起显示在此处",
        "Offers out": "已发出的录用通知",
        "Awaiting signature": "等待签署中",
        "Upcoming interviews": "近期面试",
        "Nothing scheduled": "暂无排期计划",
        "Nothing today": "今日暂无候选人安排"
    },
    "inventory": {
        "All above thresholds": "全部处于阈值以上",
        "Nothing missing": "无缺货异常",
        "Add your first product": "添加您的首件产品",
        "Name, cost, and where it lives": "商品名称、成本及存放库位"
    },
    "photo-studio": {
        "Start with an image": "从图片开始",
        "Open a photo or layered PSD, or create something from scratch": "打开照片或分层 PSD，或从头开始创建",
        "The Assistant plans the edit with Photo Studio's own commands for you to review before anything changes": "智能助手规划图像编辑步骤，供您在应用修改前审查命令",
        "Files you open or save show up here": "您打开或保存的文件将显示在此处"
    },
    "building-design": {
        "Click to select elements, drag to select several": "点击选择构件，拖拽框选多个构件",
        "Arrow keys nudge the selection": "方向键微调选中构件",
        "Middle mouse button or two fingers pan, the wheel or pinch zooms": "鼠标中键或双指拖动平移，滚轮或捏合缩放",
        "In 3D views drag with the right mouse button or one finger to orbit": "在三维视图中右键拖拽或单指滑动以旋转视角",
        "Model buildings with walls, doors": "使用墙体、门窗等构件建立建筑模型"
    },
    "music-studio": {
        "Tab and Shift+Tab move between clips in time order": "Tab 和 Shift+Tab 按时间顺序在片段之间切换",
        "Arrow keys move the selected clips, or the cursor when nothing is selected": "方向键移动选中的片段，未选择时移动光标",
        "arrows always move the cursor": "方向键始终用于移动光标",
        "Enter opens the clip under the cursor or places the selected source there": "回车键打开光标下的片段或放置选中的源素材",
        "Left and Right change the selected clips length": "左右方向键调整选中片段的长度",
        "Delete removes the selection": "Delete 键删除选中内容"
    },
    "help-desk": {
        "Create your help desk": "创建您的服务支持台",
        "your help desk": "您的服务支持台",
        "It is ready right away": "即刻就绪",
        "It is ready right away. Invite teammates and open your help center whenever you like.": "即刻就绪。随时邀请团队成员并开启帮助中心。",
        "Invite teammates and open your help center whenever you like": "随时邀请团队成员并开启帮助中心",
        "Help desk name": "服务台名称",
        "Usually your company or team name": "通常为您的公司或团队名称",
        "Usually your company or team name. Customers see it in the help center and emails.": "通常为您的公司或团队名称。客户将在帮助中心和邮件中看到此名称。",
        "Customers see it in the help center and emails": "客户将在帮助中心和邮件通知中看到此名称",
        "Joining a team? Open the invite link an administrator sent you.": "需要加入团队？请打开管理员发送给您的邀请链接。",
        "Joining a team": "加入团队",
        "Joining": "加入",
        "team": "团队",
        "Open the invite link an administrator sent you": "打开管理员发送给您的邀请链接",
        "Source code on GitHub": "在 GitHub 上查看源码",
        "Source code": "源代码"
    },
    "cap-table": {
        "An overview of your company's equity": "公司股权全景总览",
        "An overview of your company’s equity": "公司股权全景总览",
        "No shares issued": "尚未发行股份",
        "Capital raised": "已募集资本",
        "Priced shares and convertibles": "已定价股份与可转债",
        "Option pool": "期权激励池",
        "No plan adopted": "尚未设立期权方案",
        "Ownership": "股权结构",
        "Fully diluted": "完全稀释",
        "Fully diluted, including the unallocated pool": "完全稀释（含未分配期权池）",
        "By class": "按股份类别",
        "By holder": "按持有人",
        "Nothing issued yet": "尚未发行任何股份",
        "Getting started": "开始使用",
        "Set up your company profile": "配置公司企业档案",
        "to do": "待办"
    },
    "childcare": {
        "Search children, families, staff...": "搜索幼儿、家庭、教职工...",
        "Search children, families, staff": "搜索幼儿、家庭、教职工",
        "Your school": "您的园所",
        "Kiosk": "自助签到机 (Kiosk)",
        "Log activity": "记录一日活动",
        "Children here": "今日在园幼儿",
        "enrolled": "名在园幼儿",
        "Nobody reported": "今日无人请假报备",
        "Staff on site": "在岗教职工",
        "Ratio alerts": "师生比预警",
        "All rooms in ratio": "所有班级师生比正常"
    },
    "contracts": {
        "Store contracts, get ahead of renewal deadlines, track who owes what to whom, and keep documents next to the people behind them": "归档合同、掌握到期节点、追踪权利义务，让文件与当事人紧密关联",
        "Everything lives in your own local storage": "所有数据完全保存在您的本地安全存储中",
        "Renewal and notice period tracking that warns you before deadlines": "续约与通知期预警，在截止日期前自动提醒",
        "Renewal and notice": "续约与通知期",
        "period tracking that warns you before deadlines": "在截止日期前进行预警跟踪",
        "Explore with sample data": "使用示例数据体验",
        "Skip for now": "暂时跳过",
        "Obligations extracted from contract text by AI, reviewed by you": "AI 从合同文本提取履约义务，由您审核确认",
        "Contacts connected to every agreement and document": "当事人与每份协议及文档紧密绑定"
    },
    "field-service": {
        "Search clients, jobs, quotes...": "搜索客户、工单、报价...",
        "Search clients, jobs, quotes": "搜索客户、工单、报价",
        "Get set up": "快速配置",
        "Add your team": "添加您的团队",
        "Add your first client": "添加第一个客户",
        "Send your first quote": "发送第一份报价",
        "Assessments today": "今日勘测评估",
        "Awaiting response": "等待客户回复",
        "Drafts": "草稿",
        "Requires invoicing": "待开具发票",
        "Awaiting payment": "等待付款",
        "Owed to you": "应收账款",
        "Today's appointments": "今日服务预约",
        "Today appointments": "今日服务预约"
    },
    "fleet": {
        "Search vehicles, issues, parts...": "搜索车辆、故障、配件...",
        "Search vehicles, issues, parts": "搜索车辆、故障、配件",
        "Here is where your fleet stands today": "今日车队运行全景",
        "Start inspection": "开始车况检查",
        "Report issue": "上报故障",
        "Get your fleet set up": "配置您的车队",
        "A few steps and the dashboard fills itself in": "只需简单几步即可填满仪表盘",
        "few steps and the dashboard fills itself in": "只需简单几步即可填满仪表盘",
        "Add your vehicles": "添加您的车辆",
        "Add them one at a time, or import": "逐台添加或批量导入",
        "Add them one at, time, or import": "逐台添加或批量导入"
    },
    "hiring": {
        "Interviews you schedule show up here with their calendar links": "您安排的面试将连同日程链接一起显示在此处",
        "Offers out": "已发出的录用通知",
        "Awaiting signature": "等待签署中",
        "Upcoming interviews": "近期面试",
        "Nothing scheduled": "暂无排期计划",
        "Nothing today": "今日暂无候选人安排",
        "No stuck candidates, expiring offers, or unfinished onboarding": "无停滞候选人、即将到期 Offer 或未完成入职",
        "Recently added": "最新添加",
        "No candidates yet": "暂无候选人",
        "New applicants land here as you add them": "新申请人将在添加后显示在此处",
        "Hiring": "招聘管理"
    },
    "inventory": {
        "All above thresholds": "全部处于阈值以上",
        "Nothing missing": "无缺货异常",
        "Add your first product": "添加您的首件产品",
        "Name, cost, and where it lives": "商品名称、成本及存放库位",
        "Bring an existing sheet, columns are detected automatically": "导入现有表格文件，系统自动识别字段列",
        "locations": "库位"
    },
    "audio-studio": {
        "No open files": "没有打开的文件",
        "Drop audio here or use File, Open": "拖放音频至此或通过 文件 > 打开",
        "Drop audio here or use File": "拖放音频至此或使用文件菜单",
        "Audio File": "音频文件",
        "Multitrack Session": "多轨工程会话",
        "Open an audio file or": "打开音频文件或",
        "multitrack session, then assign an audio type here": "多轨工程，然后在此指定音频类型",
        "Open an audio file or multitrack session, then assign an audio type here": "打开音频文件或多轨会话，然后在此指定音频类型",
        "then assign an audio type here": "然后在此指定音频类型"
    },
    "backgammon": {
        "Colour, clock and cube take effect when new game starts": "棋子颜色、棋钟与倍数骰子设置将在新对局开始时生效",
        "Colour, clock and cube take effect when a new game starts": "棋子颜色、棋钟与倍数骰子设置将在新对局开始时生效",
        "Colour, clock and cube take effect when": "棋子颜色、棋钟与倍数骰子设置将在",
        "new game starts": "新对局开始时生效",
        "You play White": "您执白棋",
        "Roll to see who starts": "掷骰子决定先手"
    },
    "building-design": {
        "Click to select elements, drag to select several": "点击选择构件，拖拽框选多个构件",
        "Arrow keys nudge the selection": "方向键微调选中构件",
        "Middle mouse button or two fingers pan, the wheel or pinch zooms": "鼠标中键或双指拖动平移，滚轮或捏合缩放",
        "Model buildings with walls, doors": "使用墙体、门窗等构件建立建筑模型",
        "Model buildings with walls, doors, windows, floors": "使用墙体、门窗、楼板等构件建立建筑模型",
        "doors, windows, floors": "门窗、楼板"
    },
    "cad": {
        "Use the mouse or touch to pick points and select objects": "使用鼠标或触控选取点并选择对象",
        "Type commands such as LINE or CIRCLE and press Enter": "输入命令（如 LINE 或 CIRCLE）并按回车",
        "Coordinates can be typed as": "坐标可输入为",
        "This app is in early development, Features may change and drawings could be lost, so please do not rely on it for real projects yet": "该应用目前处于早期阶段，功能可能调整且图纸未云端持久，请勿用于关键生产工程"
    },
    "cap-table": {
        "An overview of your company's equity": "公司股权全景总览",
        "An overview of your company’s equity": "公司股权全景总览",
        "No shares issued": "尚未发行股份",
        "Capital raised": "已募集资本",
        "Priced shares and convertibles": "已定价股份与可转债",
        "Option pool": "期权激励池",
        "No plan adopted": "尚未设立期权方案",
        "Ownership": "股权结构",
        "Fully diluted": "完全稀释",
        "Fully diluted, including the unallocated pool": "完全稀释（含未分配期权池）",
        "By class": "按股份类别",
        "By holder": "按持有人",
        "Nothing issued yet": "尚未发行任何股份",
        "Getting started": "开始使用",
        "Set up your company profile": "配置公司企业档案",
        "to do": "待办",
        "share class": "股份类别",
        "Issue founder shares": "发行创始人股份",
        "Adopt an equity plan and reserve shares": "设立期权激励方案并预留股份",
        "Grant options or add": "授予期权或添加",
        "Coming up": "近期节点",
        "Cliffs, vesting, deadlines, maturities": "成熟锁定期、行权节点与到期日",
        "Cliffs, vesting deadlines, maturities": "成熟锁定期、行权节点与到期日"
    },
    "childcare": {
        "Search children, families, staff...": "搜索幼儿、家庭、教职工...",
        "Search children, families, staff": "搜索幼儿、家庭、教职工",
        "Your school": "您的园所",
        "Kiosk": "自助签到机 (Kiosk)",
        "Log activity": "记录一日活动",
        "Children here": "今日在园幼儿",
        "enrolled": "名在园幼儿",
        "Nobody reported": "今日无人请假报备",
        "Staff on site": "在岗教职工",
        "Ratio alerts": "师生比预警",
        "All rooms in ratio": "所有班级师生比正常",
        "Room ratios": "班级师生比",
        "As of": "截至",
        "No rooms yet": "暂无班级",
        "Add your classrooms to track who is where": "添加班级教室以掌握幼儿与教师分布"
    },
    "contracts": {
        "Store contracts, get ahead of renewal deadlines, track who owes what to whom, and keep documents next to the people behind them": "归档合同、掌握到期节点、追踪权利义务，让文件与当事人紧密关联",
        "Everything lives in your own local storage": "所有数据完全保存在您的本地安全存储中",
        "Renewal and notice period tracking that warns you before deadlines": "续约与通知期预警，在截止日期前自动提醒",
        "Renewal and notice": "续约与通知期",
        "period tracking that warns you before deadlines": "在截止日期前进行预警跟踪",
        "Explore with sample data": "使用示例数据体验",
        "Skip for now": "暂时跳过",
        "Obligations extracted from contract text by AI, reviewed by you": "AI 从合同文本提取履约义务，由您审核确认",
        "Contacts connected to every agreement and document": "当事人与每份协议及文档紧密绑定"
    },
    "field-service": {
        "Search clients, jobs, quotes...": "搜索客户、工单、报价...",
        "Search clients, jobs, quotes": "搜索客户、工单、报价",
        "Get set up": "快速配置",
        "Add your team": "添加您的团队",
        "Add your first client": "添加第一个客户",
        "Send your first quote": "发送第一份报价",
        "Assessments today": "今日勘测评估",
        "Awaiting response": "等待客户回复",
        "Drafts": "草稿",
        "Requires invoicing": "待开具发票",
        "Awaiting payment": "等待付款",
        "Owed to you": "应收账款",
        "Today's appointments": "今日服务预约",
        "Today appointments": "今日服务预约",
        "Nothing scheduled today": "今日暂无排程任务",
        "Schedule a job or add a task to plan your day": "排定工单或添加任务以规划您的一天",
        "Schedule job or add": "排定工单或添加",
        "task to plan your day": "任务以规划您的一天",
        "job": "工单",
        "Revenue": "业务营收",
        "Collected in": "已实收",
        "Nothing is overdue or waiting on you": "暂无逾期或待处理事项",
        "Set up your business": "配置您的企业"
    },
    "fleet": {
        "Search vehicles, issues, parts...": "搜索车辆、故障、配件...",
        "Search vehicles, issues, parts": "搜索车辆、故障、配件",
        "Here is where your fleet stands today": "今日车队运行全景",
        "Start inspection": "开始车况检查",
        "Report issue": "上报故障",
        "Get your fleet set up": "配置您的车队",
        "A few steps and the dashboard fills itself in": "只需简单几步即可填满仪表盘",
        "few steps and the dashboard fills itself in": "只需简单几步即可填满仪表盘",
        "Add your vehicles": "添加您的车辆",
        "Add them one at a time, or import": "逐台添加或批量导入",
        "Add them one at, time, or import": "逐台添加或批量导入",
        "Contacts can be assigned vehicles, work orders, and renewals like license expiry": "联系人可关联车辆、工单以及年检等证照到期换证提醒",
        "Add them one at a time, or import a spreadsheet": "逐台添加或通过表格文件导入",
        "spreadsheet": "表格文件"
    },
    "hiring": {
        "Interviews you schedule show up here with their calendar links": "您安排的面试将连同日程链接一起显示在此处",
        "Offers out": "已发出的录用通知",
        "Awaiting signature": "等待签署中",
        "Upcoming interviews": "近期面试",
        "Nothing scheduled": "暂无排期计划",
        "Nothing today": "今日暂无候选人安排",
        "No stuck candidates, expiring offers, or unfinished onboarding": "无停滞候选人、即将到期 Offer 或未完成入职",
        "Recently added": "最新添加",
        "No candidates yet": "暂无候选人",
        "New applicants land here as you add them": "新申请人将在添加后显示在此处",
        "Hiring": "招聘管理",
        "Hiring, in one place": "一站式招聘管理",
        "Job pages, candidate pipeline, interviews, scorecards, offers": "职位发布、候选人漏斗、面试安排、评估表及录用通知",
        "scorecards": "评估表",
        "pipeline": "招聘漏斗"
    },
    "inventory": {
        "All above thresholds": "全部处于阈值以上",
        "Nothing missing": "无缺货异常",
        "Add your first product": "添加您的首件产品",
        "Name, cost, and where it lives": "商品名称、成本及存放库位",
        "Bring an existing sheet, columns are detected automatically": "导入现有表格文件，系统自动识别字段列",
        "locations": "库位"
    },
    "legal": {
        "No tasks due today": "今日无截止任务",
        "Calendar events": "日程事件",
        "Nothing on your calendar today": "今日日程暂无安排",
        "Recent matters": "最近办理案件",
        "No recent matters": "暂无最近案件",
        "Matters you work on will show up here": "您承办的案件将显示在此处",
        "My billable hours": "我的计费工时"
    },
    "parametric": {
        "Loading the geometry engine": "正在加载几何引擎..."
    },
    "photo-studio": {
        "Open a photo or layered PSD, or create something from scratch": "打开照片或分层 PSD，或从头开始创建",
        "Open, photo or, layered PSD, or create something from scratch": "打开照片或分层 PSD，或从头开始创建"
    },
    "property-management": {
        "Open work orders": "未完成工单",
        "None urgent": "暂无紧急事项",
        "No outstanding balances": "暂无欠费余额",
        "Every tenant is paid up": "所有租客已付清",
        "Income and expenses": "收支流水",
        "Financials": "财务数据",
        "No income or expenses yet": "暂无收支记录",
        "Rent charges, bills and expenses show up here month by month": "租金收取、账单与费用支出将按月份汇总显示在此处"
    },
    "shifts": {
        "Plan schedules, approve swaps, and track attendance": "规划排班轮次、审批换班调班并跟踪考勤",
        "Everything is stored locally, never sold or shared": "所有数据均保存在本地存储，隐私绝对安全",
        "Set up my team": "配置我的团队",
        "Explore with sample data": "使用示例数据体验",
        "Skip for now": "暂时跳过"
    },
    "survey": {
        "Your surveys": "您的问卷",
        "All statuses": "全部状态",
        "Drafts": "草稿",
        "Last updated": "最后更新",
        "Date created": "创建日期",
        "Title": "标题",
        "Use template": "使用模板",
        "Use, template": "使用模板",
        "Sort": "排序"
    },
    "time-tracking": {
        "Set up a client and project, then start tracking": "添加客户与项目后即可开始跟踪工时",
        "Set up client and project, then start tracking": "添加客户与项目后即可开始跟踪工时",
        "Set up, client and, project, then start tracking": "添加客户与项目后即可开始跟踪工时"
    },
    "circuits": {
        "You can work without an account, projects stay in this browser until you sign in": "无需账号即可设计，工程保存在本地浏览器中",
        "to keep projects in your own cloud storage and open them anywhere": "将工程存储在本地沙箱中并随时随地打开",
        "Open a document to see its properties": "打开文档以查看其属性",
        "Open document to see its properties": "打开文档以查看其属性",
        "Early preview": "早期预览版",
        "circuits": "电路设计"
    },
    "contacts": {
        "Choose someone from the list, or add a new contact to get started": "从列表中选择人员，或添加新联系人以开始使用"
    }
}

for json_file in glob.glob(os.path.join(DICT_DIR, "*.json")):
    app_id = os.path.basename(json_file)[:-5]
    with open(json_file, "r", encoding="utf-8") as f:
        data = json.load(f)
    
    # 注入全局短语
    for k, v in GLOBAL_PHRASES.items():
        data[k] = v
        
    # 注入特定应用短语
    if app_id in APP_SPECIFIC:
        for k, v in APP_SPECIFIC[app_id].items():
            data[k] = v
            
    with open(json_file, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

print(f"Enriched all {len(glob.glob(os.path.join(DICT_DIR, '*.json')))} app dictionaries successfully!")
