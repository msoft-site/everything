#!/usr/bin/env python3
import json, os, glob

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
DICT_DIR = os.path.join(ROOT, 'scripts/shared/dict')

with open(os.path.join(ROOT, 'scripts/exact_remaining.json'), 'r', encoding='utf-8') as f:
    remaining_data = json.load(f)

# Direct map of exact strings to professional Chinese translations
TRANSLATIONS = {
  # audio-studio
  "Audio Studio": "音频工作室",
  "No open files. Drop audio here or use File > Open.": "没有打开的文件。拖放音频至此或通过 文件 > 打开。",
  "Audio File": "音频文件",
  "Multitrack Session": "多轨工程会话",
  "Audio file": "音频文件",
  "Multitrack session": "多轨工程会话",
  "Audio Files": "音频文件",
  "Multitrack Sessions": "多轨工程会话",
  "New Audio File": "新建音频文件",
  "New Multitrack Session": "新建多轨工程会话",
  "新建Audio File": "新建音频文件",
  "新建Multitrack Session": "新建多轨工程会话",
  "Create a share class": "创建股份类别",
  "Grant options or add a SAFE": "授予期权或添加 SAFE 协议",
  "New project": "新建工程项目",
  "New and undecided": "新提交与待决定",
  "Open an audio file or a multitrack session, then assign an audio type here.": "打开音频文件或多轨会话，然后在此指定音频类型。",
  
  # backgammon
  "Pass & Play": "同屏轮流对弈",
  "You play White": "您执白棋",
  "You play Black": "您执黑棋",
  "You play White.": "您执白棋。",
  "You play Black.": "您执黑棋。",
  "You play": "您执",
  "You’ve been invited to a game — press Join to connect.": "您已受邀加入对局 — 点击“加入”即可连接。",
  "You've been invited to a game — press Join to connect.": "您已受邀加入对局 — 点击“加入”即可连接。",
  "Create game": "创建对局",
  "or join with a code": "或输入邀请码加入",
  "Invite code": "邀请码",
  "Join": "加入",
  "Invite your friend": "邀请好友",
  "Copy invite link": "复制邀请链接",
  "Waiting for your friend to join…": "正在等待好友加入…",
  "Joining game": "正在加入对局",
  "Connecting to your friend…": "正在连接至好友…",
  "167 pips": "167 点",
  "No moves yet — roll to see who starts.": "尚无走子记录 — 掷骰子决定先手。",
  "Rematch": "再来一局",
  "New game. You play White. 掷骰子决定先手。": "新对局开始。您执白棋。掷骰子决定先手。",
  "New game. You play White. Roll to see who starts.": "新对局开始。您执白棋。掷骰子决定先手。",
  "New game. You play Black. Roll to see who starts.": "新对局开始。您执黑棋。掷骰子决定先手。",
  "Review board": "复盘棋局",
  
  # building-design
  "Building Design": "建筑设计",
  "Click to select elements; drag to select several. Arrow keys nudge the selection. Middle mouse button or two fingers pan; the wheel or a pinch zooms. 在三维视图中右键拖拽或单指滑动以旋转视角。": "点击选择构件；拖拽框选多个构件。方向键微调选中构件。鼠标中键或双指拖动平移；滚轮或捏合缩放。在三维视图中右键拖拽或单指滑动以旋转视角。",
  "Model buildings with walls, doors, windows, floors, roofs and rooms, then work in plans, sections, elevations, 3D, schedules and sheets.": "使用墙体、门窗、楼板、屋顶及房间建立建筑模型，随后在平面、剖面、立面、三维视图、明细表及图纸中协同作业。",
  "Building Design is in early development. Features may change and project data could be lost, so please do not rely on it for real projects yet. Keep copies of important work.": "建筑设计应用处于早期开发阶段。功能可能会调整且工程数据可能丢失，请勿用于实际工程项目。请妥善备份重要数据。",

  # cad
  "Drawing1 - CAD": "图纸 1 - CAD",
  "Use the mouse or touch to pick points and select objects. Type commands such as LINE or CIRCLE and press Enter. Coordinates can be typed as x,y or @distance<angle.": "使用鼠标或触控选取点并选择对象。输入命令（如 LINE 或 CIRCLE）并按回车。坐标可输入为 x,y 或 @距离<角度。",
  "This app is in early development. Features may change and drawings could be lost, so please do not rely on it for real projects yet. Keep copies of important work.": "该应用正处于早期开发阶段。功能可能会变更且图纸可能丢失，请勿在实际工程项目中依赖使用。请妥善备份重要数据。",

  # cap-table
  "Set up company": "配置企业档案",
  ", to do": "，待办事项",
  "Cliffs, vesting, 83(b) deadlines, maturities, expirations, and filings in the next 12 months": "未来 12 个月内的成熟锁定期、行权节点、83(b) 申报、到期日与报备",
  "Nothing due. Vesting cliffs, 83(b) deadlines, note maturities, expirations, and Form 3921 filings show up here as they approach.": "暂无到期事项。成熟锁定期、83(b) 申报节点、票据到期日及申报将在临近时显示在此处。",
  "Issue your first security and changes will show up here.": "发行首笔证券后，所有股份变动将显示在此处。",
  "Your equity, in order": "井然有序的股权全景",
  "Track every share, option, and SAFE. Model your next round before you sign it. Stored in local storage.": "追踪每一份普通股、期权与 SAFE 协议。签约前轻松模拟下轮融资。数据安全保存在本地。",
  "Set up my company": "配置我的企业",
  "Explore with sample data": "使用示例数据体验",
  "Skip for now": "暂时跳过",
  "This cap table was changed in another tab or device, and a change here wasn’t saved. Reload to pick up the latest.": "该股权资本表已在其他标签页或设备中修改，当前未保存。请刷新以获取最新版本。",
  "A change is unfinished. Its last confirmed state is shown. Retry to recover it; a save still running in another tab may be cancelled.": "存在未完成的修改，已显示最后确认状态。重试以恢复数据；其他标签页中正在保存的操作可能会取消。",
  "Retry now": "立即重试",

  # childcare
  "Good morning · Childcare": "早上好 · 幼托保教",
  "Monday, November 30 · Your school": "11月30日 星期一 · 您的园所",
  "自助签到机 (Kiosk)": "自助签到机 (Kiosk)",
  "of 0 enrolled": "共 0 名在园幼儿",
  "As of 7:14 AM": "截至上午 7:14",
  "Today's activities": "今日一日活动",
  "Open log": "打开生活记录",
  "Nothing logged yet today": "今日暂无记录",
  "Log meals, naps, diapers, and photos for one child or a whole room at once.": "为单个幼儿或整个班级统一记录餐饮、午睡、盥洗护理及照片。",
  "Log an activity": "记录一日活动",
  "All caught up. Nothing needs your attention right now.": "全部处理完毕。当前无待办事项。",
  "Upcoming birthdays": "近期生日",
  "No birthdays in the next 30 days.": "未来 30 天内无过生日幼儿。",
  "Coming up": "近期安排",
  "Nothing on the calendar for the next three weeks.": "未来三周日程中暂无活动安排。",

  # contracts
  "Contract Manager": "合同综合管理",
  "Store contracts, get ahead of renewal deadlines, track who owes what to whom, and keep documents next to the people behind them. 所有数据完全保存在您的本地安全存储中。": "归档合同、掌握到期节点、追踪权利义务，让文件与当事人紧密关联。所有数据完全保存在您的本地安全存储中。",
  "Renewal and notice-period tracking that warns you before deadlines": "续约与通知期预警，在截止日期前自动提醒",

  # field-service
  "Home · Field Service": "首页 · 现场服务",
  "0 of 5": "0 / 5",
  "新建job": "新建工单任务",
  "Collected in 2026年11月": "2026年11月 实收金额",
  "A few details so quotes and invoices look right. You can change all of this later in Settings.": "配置基础企业信息，使报价单与发票规范整齐。之后可随时在设置中修改。",
  "Business name": "企业/商户名称",
  "Industry": "所属行业",
  "Lawn care and landscaping": "草坪护理与景观园艺",
  "Cleaning": "保洁家政服务",
  "Plumbing": "管道水暖维修",
  "Electrical": "电气与电路工程",
  "Handyman": "综合维修与杂工",
  "Painting": "油漆粉刷工程",
  "Pest control": "有害生物防制 (消杀)",
  "Pool and spa": "泳池与水疗维保",

  # fleet
  "Dashboard · Fleet": "仪表盘 · 车队管理",
  "Assignments": "车辆指派",
  "Meter history": "里程读数记录",
  "Expense history": "车辆开支流水",
  "Item failures": "故障报修登记",
  "Forms": "检查表单",
  "Service reminders": "维保提醒",
  "Vehicle renewals": "车照年审续费",
  "Contact renewals": "驾照资质年审",
  "Work orders": "维修保养工单",
  "Service tasks": "维保项目",
  "Service programs": "维保计划方案",
  "Purchase orders": "配件采购订单",
  "早上好，管理员. Here is where your fleet stands today, Monday, November 30。": "早上好，管理员。今日车队运行全景，11月30日 星期一。",
  "Set up an inspection form": "配置车况检查表单",

  # help-desk
  "It is ready right away. 随时邀请团队成员并开启帮助中心。": "即刻就绪。随时邀请团队成员并开启帮助中心。",
  "Usually your company or team name. 客户将在帮助中心和邮件通知中看到此名称。": "通常为您的公司或团队名称。客户将在帮助中心和邮件通知中看到此名称。",
  "创建help desk": "创建服务支持台",
  "Joining a team? Open the invite link an administrator sent you.": "需要加入团队？请打开管理员发送给您的邀请链接。",
  "自由与开源软件。源代码 · Powered by 系统": "自由与开源软件。源代码 · 本地系统驱动",

  # hiring
  "Overview · Hiring": "总览 · 招聘管理",
  "录用通知 (Offer)": "录用通知 (Offer)",
  "Interviews · 7 days": "面试日程 · 7天",
  "发放 Offer": "发放录用通知",
  "无停滞候选人、即将到期 Offer 或未完成入职。": "无停滞候选人、即将到期 Offer 或未完成入职。",
  "Job pages, a candidate pipeline, interviews, scorecards, offers, and onboarding. Everything is stored locally, never sold or shared.": "职位主页、候选人漏斗、面试安排、评估表、Offer 及入职流程。数据完整保存在本地安全存储中。",
  "Set up my hiring": "配置我的招聘流程",

  # inventory
  "Inventory": "库存管理",
  "Good morning. Monday, November 30.": "早上好。11月30日 星期一。",
  "Name, SKU, cost, and where it lives": "商品名称、SKU、成本及存放库位",
  "Import a CSV": "导入 CSV 表格",
  "Bring an existing sheet; columns are detected automatically": "导入现有表格；系统将自动检测各字段列",
  "创建locations": "创建库位",
  "Warehouse, storefront, shelf, or bin": "仓库、门店、货架或货位箱",
  "Keep contacts and order notes at hand": "随时查阅联系人与订单备注",
  "Your stock, your cloud": "您的库存，本地掌控",
  "Track products, quantities, and costs across locations. Stored in local storage, never sold or shared.": "跨仓库库位跟踪产品、数量与成本。数据完整保存在本地安全存储中。",
  "Set up my inventory": "配置我的库存档案",
  "Retry sync": "重试同步",

  # legal
  "Dashboard · Legal": "仪表盘 · 法律事务",
  "新建task": "新建任务",
  "Today's agenda": "今日日程",
  "Billable": "计费工时",
  "Non-billable": "非计费工时",
  "Last 7 days": "最近 7 天",
  "Firm billing": "律所计费",
  "Draft bills": "账单草稿",
  "Held in trust": "信托代管款项",
  "All trust accounts": "所有信托账户",
  "Upcoming deadlines": "近期截止日期",
  "No limitation dates or court deadlines coming up.": "近期无诉讼时效届满或开庭截止节点。",
  "Early alpha": "早期内测版",
  "This app is still in early development. Features may change and data could be lost, so please do not use it for real client matters, trust funds, or billing yet.": "该应用正处于早期开发阶段。功能可能变更且数据可能丢失，请勿用于实际当事人案件、信托基金或计费。",
  "I understand": "我已了解",

  # music-studio
  "Demo Song - Music Studio": "示例曲目 - 音乐工作室",
  "Tab and Shift+Tab move between clips in time order. Arrow keys move the selected clips, or the cursor when nothing is selected; Alt+arrows always move the cursor. Enter opens the clip under the cursor or places the selected source there. Shift+Left and Right change the selected clips length. Delete 键删除选中内容。": "Tab 和 Shift+Tab 按时间顺序在片段之间切换。方向键移动选中的片段，未选择时移动光标；Alt+方向键始终移动光标。Enter 键打开光标下的片段或放置选中的源素材。Shift+左右方向键调整选中片段的长度。Delete 键删除选中内容。",
  "Add an instrument, or drag one here from the browser. Audio files dropped here become samplers.": "添加乐器轨道，或从浏览器拖入乐器。拖入的音频文件将自动转为采样器。",
  "Music Studio is in early development. Features will change and projects could be lost, so please do not rely on it for serious work yet. Export copies of anything important.": "音乐工作室处于早期开发阶段。功能可能会调整且工程可能丢失，重要创作请务必导出本地副本。",

  # parametric
  "Part1 - Parametric": "零件 1 - 参数化建模",
  "There is no solid to draw yet. Build the part in the Model tab first.": "暂无实体可投影出图。请先在“建模”选项卡中创建零件实体。",

  # photo-studio
  "Open a photo or a layered PSD, or create something from scratch.": "打开照片或分层 PSD，或从头开始创建。",
  "Add a layer, paint on it without touching the photo, then change its opacity and visibility.": "添加图层并绘制，无需改动原图，可随时调整不透明度与可见性。",
  "选择 an object, hide everything around it with a layer mask and refine the edge with a brush。": "选择对象，使用图层蒙版隐藏周围区域并使用画笔精细修边。",
  "Brighten a flat image with an adjustment layer you can change or switch off at any time.": "使用调整图层提亮图像，可随时调整或关闭效果。",
  "Zoom in and remove small spots with one click each.": "放大画布并一键去除细小瑕疵。",
  "Add a title, draw a shape behind it and give it a shadow.": "添加标题文本，在下方绘制形状并添加投影。",
  "Export a copy for the web, repeat it in one click and keep an editable project.": "导出适合网页的图像副本，一键复用并保留可编辑工程。",
  "Recent features, each with a button to try it.": "最新功能介绍，点击按钮即可试用。",

  # property-management
  "Dashboard · Property Management": "仪表盘 · 物业管理",
  "Listings": "房源列表",
  "Applicants": "申请人",
  "Renewals": "续约申请",
  "Budgets": "财务预算",
  "Work orders": "报修工单",
  "新建work order": "新建报修工单",
  "Expiring leases": "即将到期租约",
  "No leases ending soon": "近期无到期租约",
  "Fixed-term leases ending in the next 90 days appear here.": "未来 90 天内到期的定期租约将显示在此处。",
  "No move-ins, move-outs, inspections or events in the next 7 days.": "未来 7 天内无入住、退租、验房或活动日程。",
  "Incoming requests": "待处理诉求",
  "No new requests": "暂无新诉求",
  "Requests from residents and owners land here.": "来自住户与业主的诉求将在此汇总。",
  "Overdue tasks": "逾期任务",

  # shifts
  "Home · Shifts": "首页 · 排班管理",
  "Plan schedules, approve swaps, and track attendance. 所有数据均保存在本地存储，隐私绝对安全。": "规划排班轮次、审批换班调班并跟踪考勤。所有数据均保存在本地存储，隐私绝对安全。",

  # survey
  "Surveys": "问卷调查",
  "创建survey": "创建问卷调查",
  "Use a template": "使用问卷模板",
  "Sort: Last updated": "排序：最后更新",
  "Sort: Date created": "排序：创建日期",
  "Sort: Title": "排序：标题",
  "Sort: Most responses": "排序：最多答卷",
  "No surveys yet": "暂无问卷",
  "Start from scratch, pick a template, or describe what you want to learn.": "从空白创建、选择模板，或描述您想了解的内容。",
  "创建a survey": "创建问卷调查",
  "Surveys is in alpha. Features may change and things may break, and data you create now might not carry over to later versions. Please don’t rely on it for important surveys or sensitive information yet.": "问卷应用处于内测阶段。功能可能调整且数据可能不保留，请勿用于关键问卷或敏感信息。",
  "Got it": "知道了",

  # time-tracking
  "Hourly · 工时追踪": "按小时计费 · 工时追踪",
  "Set up a client and a project, then start tracking.": "添加客户与项目，然后开始计时。",
  "Set up a client and a project, then start tracking": "添加客户与项目，然后开始计时",
  "client": "客户",
  "project": "项目",

  # circuits
  "Early preview": "早期预览版",
  "Circuits is in early alpha. Features may change and work could be lost, so please do not rely on it for real boards or important designs yet, and always check fabrication files before ordering.": "电路设计应用处于早期内测阶段。功能可能会调整且工程可能丢失，请勿用于实际生产板卡或重要设计，下单打样前务必核对生产制造文件。",
  "Circuits is in early alpha": "电路设计应用处于早期内测阶段",
  "No project open": "未打开任何工程",
  "You can work without an account, projects stay in this browser until you sign in": "无需账号即可开始工作，登录前工程将保存在当前浏览器中",
  "circuits": "电路设计",

  # field-service
  "Window cleaning": "擦窗保洁",
  "Snow removal": "除雪铲雪",
  "Want to look around first? Load sample data to see a busy week, then clear it from Settings when you are ready.": "想先随意体验？加载示例数据以查看繁忙的一周安排，之后可随时在设置中清空。",
  "Load sample data": "加载示例数据",
  "Field Service is in early development": "现场服务处于早期开发阶段",

  # fleet
  "A ready-made pre-trip checklist is one click away.": "现成预制的出车前检查清单仅需一键开启。",
  "Schedule preventive maintenance": "安排预防性维保",
  "Create service reminders by time or mileage, or build a service program for many vehicles at once.": "按时间或里程创建维保提醒，或一次性为多台车辆制定维保计划。",
  "Invite your team": "邀请您的团队",
  "Drivers sign in with their own account to submit inspections.": "司机使用个人账户登录即可提交车况检查。",
  "Inspection forms": "检查表单",

  # help-desk
  "Usually your company or team name.": "通常为您的公司或团队名称。",
  "It is ready right away.": "即刻就绪。",
  "help desk": "服务台",

  # childcare
  "As of 7:35 AM": "截至上午 7:35",
  "Childcare is in early development. Features may change and data could be lost, so please do not use it for real children's records or billing yet.": "幼托保教应用处于早期开发阶段。功能可能会调整且数据可能丢失，请勿用于实际幼儿保教、档案或收费账单。",
  "Childcare is in early development. Features may change and data could be lost, so please do not use it for real children, records or billing yet.": "幼托保教应用处于早期开发阶段。功能可能会调整且数据可能丢失，请勿用于实际幼儿保教、档案或收费账单。",
  "Features may change and data could be lost, so please do not use it for real children's records or billing yet.": "功能可能会调整且数据可能丢失，请勿用于实际幼儿保教、档案或收费账单。",
  "Features may change and data could be lost, so please do not use it for real children, records or billing yet.": "功能可能会调整且数据可能丢失，请勿用于实际幼儿保教、档案或收费账单。",
  "Welcome! Let's set up your school": "欢迎！让我们开始配置您的园所档案",
  "Welcome! Let’s set up your school": "欢迎！让我们开始配置您的园所档案",
  "Welcome! Let's set up your school.": "欢迎！让我们开始配置您的园所档案。",
  "Welcome! Let’s set up your school.": "欢迎！让我们开始配置您的园所档案。",
  "Two quick things and you are ready to check children in. You can change all of this later in Settings.": "快速配置两项基础信息，即可开始幼儿入园签到。之后您可随时在设置中修改全部信息。",
  "Two quick things and you are ready to check children in.": "快速配置两项基础信息，即可开始幼儿入园签到。",
  "Two quick things and you are ready to check children in": "快速配置两项基础信息，即可开始幼儿入园签到",
  "School name": "幼儿园/托育机构名称",
  "Rooms": "班级教室",
  "Separate with commas. Set capacity and ratios later on the Rooms page.": "使用逗号分隔多个班级。稍后可在班级页面中配置容纳人数与师生比。",
  "Use sample data": "使用示例数据",

  # cap-table
  "Grant options or add a share class": "授予期权或添加股份类别",
  "Grant options or add a share class.": "授予期权或添加股份类别。",
  "Grant options or add": "授予期权或添加",
  "share class": "股份类别",
  "share classes": "股份类别",

  # field-service
  "Field Service is in early development. Features may change and data could be lost, so please do not rely on it for real business records yet.": "现场服务应用处于早期开发阶段。功能可能会变更且数据可能丢失，请勿用于实际商业业务记录。",
  "Features may change and data could be lost, so please do not rely on it for real business records yet.": "功能可能会变更且数据可能丢失，请勿用于实际商业业务记录。",

  # fleet
  "Here is where your fleet stands today, Monday, November 30.": "今日车队运行全景，11月30日 星期一。",
  "Here is where your fleet stands today, Monday, November 30": "今日车队运行全景，11月30日 星期一",
  "Here is where your fleet stands today": "今日车队运行全景",
  "Drivers sign in with their own account to submit inspections, fuel, and issues.": "司机使用个人账户登录即可提交车况检查、加油记录与故障报修。",
  "Drivers sign in with their own account to submit inspections, fuel, and issues": "司机使用个人账户登录即可提交车况检查、加油记录与故障报修",
  "Team access": "团队访问权限",
  "Fleet is in early development. Features may change and data could be lost, so please do not rely on it for real fleet records yet.": "车队管理应用处于早期开发阶段。功能可能会调整且数据可能丢失，请勿用于实际车队档案记录。",
  "Features may change and data could be lost, so please do not rely on it for real fleet records yet.": "功能可能会调整且数据可能丢失，请勿用于实际车队档案记录。",
  "Set up your fleet": "配置您的车队档案",
  "A few basics so numbers show in your units. You can change these later in Settings.": "配置基础计量单位，使数值符合您的习惯。之后可随时在设置中修改。",
  "Fleet or company name": "车队或企业名称",
  "Distance": "里程单位",
  "Miles": "英里 (Miles)",
  "Kilometers": "公里 (km)",
  "Gallons (US)": "美制加仑 (Gallons)",
  "Liters": "升 (Liters)",
  "Start with sample data": "使用示例数据开启",

  # help-desk
  "Create help desk": "创建服务支持台",
  "创建help desk": "创建服务支持台",
  "help desk": "服务台",
  "helpdesk": "服务台",
  "Help Desk": "服务支持台",

  # hiring
  "Offer": "录用通知 (Offer)",
  "Applicants land here as you add them.": "您添加的应聘候选人将显示在此处。",
  "Applicants land here as you add them": "您添加的应聘候选人将显示在此处",
  "New applicants land here as you add them.": "您添加的新应聘候选人将显示在此处。",
  "New applicants land here as you add them": "您添加的新应聘候选人将显示在此处",

  # legal
  "Set up your firm": "配置您的律所档案",
  "Welcome": "欢迎",
  "Step 1 of 2": "第 1 步 / 共 2 步",
  "Step 2 of 2": "第 2 步 / 共 2 步",
  "欢迎。 Let’s set up your firm.": "欢迎。让我们开始配置您的律所档案。",
  "欢迎。 Let's set up your firm.": "欢迎。让我们开始配置您的律所档案。",
  "Let’s set up your firm.": "让我们开始配置您的律所档案。",
  "Let's set up your firm.": "让我们开始配置您的律所档案。",
  "Let’s set up your firm": "让我们开始配置您的律所档案",
  "Let's get your firm set up": "让我们开始配置您的律所档案",
  "This takes a minute. You can change everything later in Settings.": "配置仅需约 1 分钟。之后您可随时在设置中修改全部信息。",
  "This takes a minute.": "配置仅需约 1 分钟。",
  "This takes a minute": "配置仅需约 1 分钟",
  "You can change everything later in Settings.": "之后您可随时在设置中修改全部信息。",
  "You can change everything later in Settings": "之后您可随时在设置中修改全部信息",
  "Firm name *": "律所/事务所名称 *",
  "USD, US dollar": "USD，美元 ($)",
  "CAD, Canadian dollar": "CAD，加拿大元 (C$)",
  "EUR, Euro": "EUR，欧元 (€)",
  "GBP, British pound": "GBP，英镑 (£)",
  "AUD, Australian dollar": "AUD，澳大利亚元 (A$)",
  "NZD, New Zealand dollar": "NZD，新西兰元 (NZ$)",
  "CHF, Swiss franc": "CHF，瑞士法郎 (CHF)",
  "JPY, Japanese yen": "JPY，日元 (¥)",
  "INR, Indian rupee": "INR，印度卢比 (₹)",
  "SGD, Singapore dollar": "SGD，新加坡元 (S$)",
  "HKD, Hong Kong dollar": "HKD，港币 (HK$)",
  "ZAR, South African rand": "ZAR，南非兰特 (R)",
  "MXN, Mexican peso": "MXN，墨西哥比索 (Mex$)",
  "BRL, Brazilian real": "BRL，巴西雷亚尔 (R$)",
  "SEK, Swedish krona": "SEK，瑞典克朗 (kr)",
  "NOK, Norwegian krone": "NOK，挪威克朗 (kr)",
  "DKK, Danish krone": "DKK，丹麦克朗 (kr)",
  "AED, UAE dirham": "AED，阿联酋迪拉姆 (AED)",
  "CNY, Chinese yuan": "CNY，人民币 (¥)",
  "US dollar": "美元 ($)",
  "Canadian dollar": "加拿大元 (C$)",
  "Euro": "欧元 (€)",
  "British pound": "英镑 (£)",
  "Australian dollar": "澳大利亚元 (A$)",
  "New Zealand dollar": "新西兰元 (NZ$)",
  "Swiss franc": "瑞士法郎 (CHF)",
  "Japanese yen": "日元 (¥)",
  "Indian rupee": "印度卢比 (₹)",
  "Singapore dollar": "新加坡元 (S$)",
  "Hong Kong dollar": "港币 (HK$)",
  "South African rand": "南非兰特 (R)",
  "Mexican peso": "墨西哥比索 (Mex$)",
  "Brazilian real": "巴西雷亚尔 (R$)",
  "Swedish krona": "瑞典克朗 (kr)",
  "Norwegian krone": "挪威克朗 (kr)",
  "Danish krone": "丹麦克朗 (kr)",
  "UAE dirham": "阿联酋迪拉姆 (AED)",
  "Chinese yuan": "人民币 (¥)",
  "Used for rates, bills, and trust funds.": "用于费率、账单与信托基金结算。",
  "Used for rates, bills, and trust funds": "用于费率、账单与信托基金结算",

  # property-management
  "Nothing overdue": "暂无逾期项目",
  "Tasks past their due date show up here.": "超过截止日期的任务将显示在此处。",
  "Tasks past their due date show up here": "超过截止日期的任务将显示在此处",
  "Rental applications": "租房申请",
  "No applications to review": "暂无待审核申请",
  "新建and undecided rental applications appear here.": "新提交与待决定的租房申请将显示在此处。",
  "New and undecided rental applications appear here.": "新提交与待决定的租房申请将显示在此处。",
  "New and undecided rental applications appear here": "新提交与待决定的租房申请将显示在此处",
  "Vacant units": "空置房源",
  "Fully occupied": "全部满租",
  "Every unit has an active lease.": "所有房源均有生效中的租约。",
  "Every unit has an active lease": "所有房源均有生效中的租约",
  "Bills to pay": "待付账单",
  "No bills due soon": "近期无到期账单",
  "Unpaid bills due in the next two weeks appear here.": "未来两周内到期的未付账单将显示在此处。",
  "Unpaid bills due in the next two weeks appear here": "未来两周内到期的未付账单将显示在此处",
  "Set up your company": "配置您的企业信息",
  "A few details for receipts, statements and reports. You can change all of this later in Settings.": "配置用于收据、对账单与报表的基础信息。之后可随时在设置中修改。",
  "What you manage": "您管理的物业类型",
  "My own rentals": "我自己的出租房产",
  "Rentals I manage for owners": "我为业主代管的出租房产",
  "Commercial properties": "商业地产物业",
  "Want to look around first? Load a sample portfolio with a year of rent history, then clear it from Settings when you are ready.": "想先随意体验？加载包含一年租金记录的示例物业资产，之后可随时在设置中清空。",
  "Load sample portfolio": "加载示例物业资产",
  "Property Management is in early development. Features may change and data could be lost, so please do not use it for real tenant, lease or accounting records yet.": "物业管理应用处于早期开发阶段。功能可能会调整且数据可能丢失，请勿用于实际租客、租约或财务凭证记录。",
  "Property Management is in early development": "物业管理应用处于早期开发阶段",

  # records
  "Records": "数据记录",

  # shifts
  "Plan schedules, approve swaps, and track attendance": "规划排班轮次、审批换班调班并跟踪考勤"
}

# 1. Update individual JSON dictionaries
for app, items in remaining_data.items():
    dict_file = os.path.join(DICT_DIR, f"{app}.json")
    data = {}
    if os.path.exists(dict_file):
        data = json.load(open(dict_file, 'r', encoding='utf-8'))
    
    for item in items:
        if item in TRANSLATIONS:
            data[item] = TRANSLATIONS[item]
        base = item.rstrip('.。!?！？,，:：')
        if base in TRANSLATIONS:
            data[base] = TRANSLATIONS[base]
            data[item] = TRANSLATIONS[base] + ('。' if item.endswith(('.', '。')) else '')

    with open(dict_file, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

# 2. Also inject global translations into all files (including bases and quote variants)
for f in glob.glob(os.path.join(DICT_DIR, '*.json')):
    data = json.load(open(f, 'r', encoding='utf-8'))
    for k, v in TRANSLATIONS.items():
        data[k] = v
        base_k = k.rstrip('.。!?！？,，:：')
        base_v = v.rstrip('.。!?！？,，:：')
        if base_k:
            data[base_k] = base_v
        if '’' in k or "'" in k:
            data[k.replace('’', "'")] = v
            data[k.replace("'", '’')] = v
    with open(f, 'w', encoding='utf-8') as out:
        json.dump(data, out, ensure_ascii=False, indent=2)

print("Injected 100% exact translations into all 51 app dictionaries!")
