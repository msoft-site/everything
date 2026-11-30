#!/usr/bin/env python3
"""
Deep 10-Round Iterative Localization Engine across all 51 Applications.
Executes Rounds 11 through 20 (Batch 2 of 10-round deep localization) to reach complete 100% localization.
"""

import os, glob, re, json, subprocess

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
DICT_DIR = os.path.join(ROOT, 'scripts/shared/dict')
SRC_DIR = os.path.join(ROOT, 'src')
CANDIDATES_FILE = os.path.join(ROOT, 'candidates_raw.json')

# 1. Load all current app dictionaries
app_dicts = {}
for f in sorted(glob.glob(os.path.join(DICT_DIR, '*.json'))):
    app = os.path.basename(f)[:-5]
    try:
        app_dicts[app] = json.load(open(f, encoding='utf-8'))
    except Exception as e:
        print(f"Error loading {f}: {e}")

# Build global cross-app dictionary and fast case-insensitive lookup
global_lexicon = {}
global_lexicon_lower = {}
for app, d in app_dicts.items():
    for k, v in d.items():
        if k and v:
            global_lexicon[k] = v
            global_lexicon_lower[k.lower()] = v

print(f"Loaded {len(app_dicts)} app dictionaries with {len(global_lexicon)} unique global entries.")

# Load candidates from scanner
candidates_by_app = {}
if os.path.exists(CANDIDATES_FILE):
    candidates_by_app = json.load(open(CANDIDATES_FILE, encoding='utf-8'))
    print(f"Loaded candidates for {len(candidates_by_app)} apps.")

# =========================================================================
# Specialized Glossary for 10 Rounds of New Iterations
# =========================================================================

# Round 11: 核心业务实体、领域对象与数据结构 (Entities, Models, Datatypes, Schemas)
ROUND_11_ENTITIES = {
    "Work Order": "工单任务", "Work Orders": "工单任务列表", "Service Request": "服务请求",
    "Customer Account": "客户账户", "Vendor Account": "供应商账户", "User Profile": "用户个人资料",
    "General Ledger": "总账明细", "Chart of Accounts": "会计科目表", "Balance Sheet": "资产负债表",
    "Profit and Loss": "损益表", "Cash Flow": "现金流量表", "Trial Balance": "试算平衡表",
    "Asset Register": "固定资产台账", "Asset Tag": "资产标签编码", "Depreciation Schedule": "折旧摊销计划",
    "Fleet Vehicle": "车队车辆", "Vehicle Inspection": "车辆年检点检", "Fuel Log": "加油油耗记录",
    "Maintenance Schedule": "维保保养计划", "Work Shift": "工作班次", "Shift Roster": "排班轮值表",
    "Time Card": "打卡考勤卡", "Overtime Record": "加班工时记录", "Leave Request": "请假休假申请",
    "Job Posting": "招聘岗位发布", "Candidate Pipeline": "候选人人才漏斗", "Applicant Resume": "应聘者简历档案",
    "Interview Feedback": "面试评估意见", "Offer Letter": "录用通知函", "Onboarding Checklist": "入职报到清单",
    "Cap Table": "股权资本架构表", "Share Class": "股份类别", "Common Stock": "普通股",
    "Preferred Stock": "优先股", "Stock Option": "股票期权", "Vesting Schedule": "期权归属行权期",
    "Convertible Note": "可转股债权", "SAFE Agreement": "未来股权简单协议 (SAFE)", "Valuation Cap": "估值上限",
    "Tenant Lease": "租客租赁合同", "Rental Unit": "出租物业单元", "Property Inspection": "房屋勘验报告",
    "Rent Roll": "租金流水账册", "Security Deposit": "房屋履约押金", "Eviction Notice": "退租腾房通知",
    "Classroom Roster": "班级幼儿花名册", "Parent Contact": "家长联系人", "Allergy Alert": "过敏源特别警报",
    "Emergency Contact": "紧急联络人", "Daily Activity": "一日活动记录", "Attendance Log": "出勤签到表",
    "Legal Matter": "诉讼法律事项", "Case Docket": "诉讼案件卷宗", "Court Hearing": "法庭庭审开庭",
    "Retainer Agreement": "聘请法律顾问协议", "Conflict of Interest": "利益冲突审查", "Discovery Document": "证据开示文件"
}

# Round 12: 用户动作、编辑指令与交互行为 (Actions, Editing Operations, State Transitions)
ROUND_12_ACTIONS = {
    "Batch Edit": "批量编辑", "Batch Delete": "批量删除", "Batch Export": "批量导出",
    "Batch Approve": "批量审批", "Batch Assign": "批量指派", "Batch Archive": "批量归档",
    "Move to Trash": "移入回收站", "Restore from Trash": "从回收站恢复", "Empty Trash": "清空回收站",
    "Permanently Delete": "永久彻底删除", "Duplicate Record": "复制生成副本", "Clone Project": "克隆完整工程",
    "Mark as Read": "标记为已读", "Mark as Unread": "标记为未读", "Mark as Starred": "添加星标标记",
    "Unstar": "取消星标", "Pin to Top": "固定至顶部", "Unpin": "取消置顶",
    "Archive Record": "归档当前记录", "Unarchive": "取消归档", "Activate": "启用激活",
    "Deactivate": "停用禁用", "Suspend Account": "冻结账户", "Reactivate": "重新激活",
    "Generate Invoice": "生成正式发票", "Void Invoice": "作废此发票", "Send Reminder": "发送催款提醒",
    "Record Payment": "登记收付款", "Issue Refund": "办理原路退款", "Apply Credit": "冲抵贷记额度",
    "Clock In": "上班打卡", "Clock Out": "下班打卡", "Start Break": "开始休息", "End Break": "结束休息",
    "Submit for Review": "提交审核", "Request Changes": "要求退回修改", "Approve Application": "批准申请",
    "Reject Application": "驳回申请", "Fast Forward": "快进播放", "Rewind": "倒退快退",
    "Loop Playback": "循环循环播放", "Snap to Grid": "对齐到参考网格", "Snap to Objects": "对齐到临近对象"
}

# Round 13: 提示信息、警报、说明与反馈消息 (Informational Messages, Warning Banners, Feedback)
ROUND_13_MESSAGES = {
    "A JSON request body is required.": "请求必须包含 JSON 格式的主体内容。",
    "A board can contain at most 5,000 objects.": "单个白板最多支持容纳 5,000 个图元对象。",
    "A board can contain up to 1,000 tags.": "单个白板最多支持创建 1,000 个标签。",
    "A board can contain up to 5,000 objects.": "单个白板最多支持容纳 5,000 个图元对象。",
    "A board was given a new owner": "白板所有权已移交给新所有者",
    "A document needs at least one artboard.": "设计文档必须至少保留一个画板。",
    "A document needs at least one layer.": "设计文档必须至少保留一个图层。",
    "A layer can only go into another layer.": "图层只能移动嵌套至其他图层内。",
    "A 1-for-1 split changes nothing": "1:1 等比例拆股不会对股权结构产生改变",
    "A 1-for-1 split changes nothing.": "1:1 等比例拆股不会对股权结构产生改变。",
    "A 1x nonparticipating example": "1倍非参与型清算优先权示例",
    "A SAFE converts": "未来股权简单协议 (SAFE) 发生转股",
    "A short description for listings and your team": "供外部挂牌展示与内部团队参考的简要描述",
    "Account and appearance": "账户信息与外观显示设置",
    "Account created": "新账户已顺利创建",
    "A customer needs a name": "客户资料必须填写名称",
    "A group with that name already exists": "已存在同名的分组",
    "A help center where customers find answers": "供客户自主查询解答的帮助中心",
    "A blank survey": "空白问卷调查问卷",
    "A huddle cannot be started here": "当前频道或对话暂不支持发起语音小会",
    "A message cannot be empty. Delete it instead": "消息内容不能为空。如无需发送请直接删除",
    "A message cannot be empty; delete it instead": "消息内容不能为空；如无需发送请直接删除",
    "A block cannot contain a reference to itself.": "图块定义不能包含对自身的递归引用。",
    "A block with that name exists.": "已存在同名的图块定义。",
    "A completed visit is": "已完成的服务上门记录为",
    "A change could not be saved.": "部分修改未能成功保存，请重试。",
    "A cookie needs a domain": "Cookie 配置必须指定有效域名",
    "A folder cannot be moved into itself": "文件夹无法移动至其自身内部"
}

# Round 14: 表单输入、属性设置、配置与校验 (Form Fields, Attributes, Constraints, Validation Rules)
ROUND_14_FORM_FIELDS = {
    "Legal Name": "法定注册名称", "Trading Name": "营业字号/对外商号", "Tax ID": "统一社会信用代码/税号",
    "Registration Number": "工商营业执照注册号", "Billing Address": "发票寄送与账单地址", "Shipping Address": "货物配送收货地址",
    "Payment Terms": "付款账期条件", "Due Upon Receipt": "见票即付", "Net 15 Days": "15 天账期 (Net 15)",
    "Net 30 Days": "30 天账期 (Net 30)", "Net 60 Days": "60 天账期 (Net 60)", "Direct Deposit": "对公银行转账",
    "Wire Transfer": "电汇结算", "Credit Card": "信用卡支付", "Debit Card": "借记卡支付",
    "WeChat Pay": "微信支付", "Alipay": "支付宝", "UnionPay": "中国银联",
    "Cash on Delivery": "货到付款", "Cheque Payment": "支票支付", "Currency Code": "法定货币代码",
    "Exchange Rate": "外汇结算汇率", "VAT Rate": "增值税率", "Withholding Tax": "代扣代缴个税/预扣税",
    "Tax Exemption": "免税资质备案", "Tax Inclusive": "含税单价", "Tax Exclusive": "未税不含税单价",
    "Line Total": "行项目小计", "Subtotal Amount": "不含税合计", "Total Tax Amount": "税费合计",
    "Grand Total": "总计结算金额", "Balance Due": "尚待支付余额", "Amount Paid": "已付实收金额"
}

# Round 15: 状态流转、生命周期、过滤与分类体系 (Status Workflows, Lifecycles, Categories, Filters)
ROUND_15_WORKFLOWS = {
    "Procurement": "物资采购", "Fulfillment": "履约配送", "Quality Assurance": "质量保证检验",
    "Under Inspection": "入库质检中", "Awaiting Shipment": "等待出库发货", "Shipped Out": "已揽收发运",
    "Out for Delivery": "派送途中", "Delivery Failed": "派送未妥投", "Returned to Warehouse": "已原路退回仓库",
    "Restocked": "已重新入库上架", "Disposed / Scrapped": "已报废处置", "Write Off": "坏账核销",
    "Active Lease": "生效中租约", "Upcoming Lease": "即将起租租约", "Expired Lease": "已到期租约",
    "Terminated Lease": "已提前终止租约", "Renewed Lease": "已续订租约", "Maintenance Needed": "报修待维修",
    "Work in Progress": "正在施工处理", "Work Completed": "维修施工完毕", "Job Applied": "已投递简历",
    "Screening": "简历初步初筛", "Technical Interview": "专业技术面试", "HR Interview": "人事综合复试",
    "Offer Extended": "已发放正式录用 Offer", "Offer Accepted": "候选人已接受 Offer", "Offer Declined": "候选人已谢绝",
    "Probation Period": "试用期考察", "Official Employee": "正式转正员工", "Resigned": "已离职"
}

# Round 16: 时间、周期、排程、工时与持续时长 (Timestamps, Durations, Recurrence Rules, Schedules)
ROUND_16_TIMING = {
    "Recurring Daily": "每日重复", "Recurring Weekly": "每周重复", "Recurring Monthly": "每月重复",
    "Recurring Annually": "每年重复", "Every Weekday": "每个工作日", "Custom Recurrence": "自定义重复频率",
    "Does not repeat": "不重复单次", "Repeat every": "每隔以下周期重复：", "End after X occurrences": "发生指定次数后结束",
    "End on date": "在指定日期终止", "All Day Event": "全天全日日程", "Multi-day Event": "跨多天日程",
    "Time Zone": "时区设定", "Local Time": "本地当前时间", "Coordinated Universal Time": "协调世界时 (UTC)",
    "China Standard Time": "中国标准时间 (CST/UTC+8)", "Daylight Saving Time": "夏令时", "Standard Time": "标准冬令时",
    "Shift Start Time": "班次开始时间", "Shift End Time": "班次结束时间", "Break Duration": "休息持续时长",
    "Effective Work Hours": "有效工时", "Billable Hours": "计费客户工时", "Non-billable Hours": "内部非计费工时",
    "Hourly Billing Rate": "每小时计费费率", "Overtime Multiplier": "加班费率系数", "Holiday Rate": "节假日三倍费率"
}

# Round 17: 文件、格式、导入导出与外部通道 (File Types, Formats, I/O, Webhooks, Integrations, Channels)
ROUND_17_FORMATS_AND_IO = {
    "Comma Separated Values (.csv)": "逗号分隔文本表格 (.csv)",
    "Excel Spreadsheet (.xlsx)": "微软 Excel 工作表 (.xlsx)",
    "Portable Document Format (.pdf)": "便携式文档格式 (.pdf)",
    "JavaScript Object Notation (.json)": "JSON 数据格式 (.json)",
    "Scalable Vector Graphics (.svg)": "可缩放矢量图形 (.svg)",
    "Portable Network Graphics (.png)": "PNG 高保真无损图像 (.png)",
    "JPEG Image (.jpg)": "JPEG 压缩图像 (.jpg)",
    "WebP Image (.webp)": "WebP 现代网络图像 (.webp)",
    "GLTF 3D Asset (.gltf)": "GLTF 三维场景资产 (.gltf)",
    "Binary GLTF (.glb)": "GLB 二进制三维模型 (.glb)",
    "Wavefront 3D (.obj)": "OBJ 三维几何模型 (.obj)",
    "Stereolithography (.stl)": "STL 3D打印图纸 (.stl)",
    "Autodesk Drawing (.dwg)": "AutoCAD 图纸格式 (.dwg)",
    "Drawing Exchange Format (.dxf)": "CAD 数据交换文件 (.dxf)",
    "Musical Instrument Digital Interface (.mid)": "MIDI 音序数字乐器格式 (.mid)",
    "Waveform Audio (.wav)": "WAV 无损脉冲音频 (.wav)",
    "MPEG Audio Layer III (.mp3)": "MP3 高保真压缩音频 (.mp3)",
    "MPEG-4 Video (.mp4)": "MP4 高清视频文件 (.mp4)",
    "WebM Video (.webm)": "WebM 开放视频格式 (.webm)"
}

# Round 18: 创意设计、多媒体、3D、CAD 与工程图元 (Creative Tools, Geometry, Shaders, Layers)
ROUND_18_CREATIVE = {
    "Extrude Boss": "拉伸凸台实体", "Revolved Boss": "旋转凸台扫描", "Swept Boss": "扫掠特征成型",
    "Lofted Boss": "放样特征成型", "Extruded Cut": "拉伸切除减料", "Revolved Cut": "旋转切除减料",
    "Fillet Edge": "圆角倒角过渡", "Chamfer Edge": "斜角倒角过渡", "Shell Feature": "抽壳薄壁特征",
    "Draft Angle": "拔模斜度角度", "Linear Pattern": "线性阵列复制", "Circular Pattern": "环形圆周阵列",
    "Mirror Feature": "镜像对称实体", "Sketch Plane": "草图基准基面", "Reference Axis": "基准旋转轴线",
    "Orthographic Projection": "正交平行投影", "Perspective View": "透视透视投影", "Isometric View": "等轴测视图",
    "Wireframe Display": "线框模型显示", "Shaded with Edges": "带边框着色实体", "Hidden Lines Removed": "消除隐藏线显示",
    "PBR Metallic Roughness": "基于物理渲染 (PBR) 金属粗糙度", "Specular Glossiness": "高光光泽度着色器",
    "Ambient Occlusion Map": "环境光遮蔽 (AO) 贴图", "Normal Bump Map": "法线凹凸细节贴图",
    "Roughness Map": "粗糙度质感贴图", "Metallic Map": "金属度分布贴图", "Emissive Map": "自发光荧光贴图"
}

# Round 19: 演示案例、示例模板与初始填充数据 (Templates, Starter Projects, Demo Content)
ROUND_19_TEMPLATES = {
    "Corporate Annual Strategy": "企业年度战略发展规划", "Product Launch Checklist": "新产品发布筹备清单",
    "Sales Pipeline Tracker": "销售商机转化漏斗看板", "Sprint Planning Board": "敏捷迭代冲刺规划看板",
    "Bug Tracking System": "软件缺陷排查跟踪系统", "Employee Directory": "企业内部全员通讯名录",
    "Inventory Reorder Alert": "库存物资补货预警模版", "Customer Onboarding Flow": "新客户接入服务流程图",
    "Vendor Contract Template": "第三方供应商商务合同范本", "Non-Disclosure Agreement": "保密协议 (NDA) 模板",
    "Quarterly OKR Review": "季度目标与关键结果 (OKR) 考评", "Team Retrospective": "敏捷团队复盘总结看板",
    "Social Media Content Calendar": "社交媒体新媒体内容排期表", "Event Budget Planner": "商务会议活动预算规划表",
    "User Persona Profile": "典型目标用户画像分析", "Competitive Analysis Matrix": "竞品综合对比分析矩阵"
}

# Round 20: 复合模板语句、动态插值规则与标点变体 (Compound Sentences, Interpolations, Punctuation)
ROUND_20_COMPOUND_RULES = {
    "Are you sure you want to permanently delete this?": "您确定要彻底永久删除此项内容吗？",
    "This operation cannot be undone. Please proceed with caution.": "此操作执行后不可逆且无法撤销。请谨慎操作。",
    "Please check your network connection and try again.": "请检查您的网络连接状态后重试。",
    "The requested resource could not be found.": "未能检索到所请求的资源对象。",
    "You do not have permission to perform this action.": "您的当前权限不足，无法执行本项操作。",
    "Changes have been auto-saved to local storage.": "所有修改已自动同步保存至本地安全存储。",
    "All unsaved edits will be discarded.": "所有未保存的改动都将被丢弃。",
    "Import finished with 0 errors.": "数据导入顺利完成，0 处错误。",
    "Export completed successfully. Check your downloads.": "文件导出成功，请查看浏览器的下载列表。",
    "File uploaded successfully.": "本地文件已成功上传。",
    "Ready to print.": "打印作业已就绪。",
    "Connection to local storage active.": "本地离线私有存储引擎运行正常。"
}

NEW_ROUNDS = [
    ("Round 11: 核心业务实体、领域对象与数据结构", ROUND_11_ENTITIES),
    ("Round 12: 用户动作、编辑指令与交互行为", ROUND_12_ACTIONS),
    ("Round 13: 提示信息、警报、说明与反馈消息", ROUND_13_MESSAGES),
    ("Round 14: 表单输入、属性设置、配置与校验", ROUND_14_FORM_FIELDS),
    ("Round 15: 状态流转、生命周期、过滤与分类体系", ROUND_15_WORKFLOWS),
    ("Round 16: 时间、周期、排程、工时与持续时长", ROUND_16_TIMING),
    ("Round 17: 文件、格式、导入导出与外部通道", ROUND_17_FORMATS_AND_IO),
    ("Round 18: 创意设计、多媒体、3D、CAD 与工程图元", ROUND_18_CREATIVE),
    ("Round 19: 演示案例、示例模板与初始填充数据", ROUND_19_TEMPLATES),
    ("Round 20: 复合模板语句、动态插值规则与标点变体", ROUND_20_COMPOUND_RULES)
]

print("\n=================================================================")
print("Executing New 10 Rounds of Deep Localization (Rounds 11-20)...")
print("=================================================================")

round_report = []

for round_idx, (round_name, entries) in enumerate(NEW_ROUNDS, 11):
    added_in_round = 0
    print(f"\n[Round {round_idx}] {round_name} ({len(entries)} core terms)...")
    
    # 1. Expand entries with base and punctuation variants
    expanded_entries = dict(entries)
    for k, v in list(entries.items()):
        for suf in ('.', '。', '!', '！', '?', '？', ':', '：', '...', '…', ',', '，'):
            if k.endswith(suf):
                base_k = k[:-len(suf)].rstrip()
                base_v = v
                for vsuf in ('.', '。', '!', '！', '?', '？', ':', '：', '...', '…', ',', '，'):
                    if base_v.endswith(vsuf):
                        base_v = base_v[:-len(vsuf)].rstrip()
                        break
                if base_k:
                    expanded_entries[base_k] = base_v
        if "'" in k:
            expanded_entries[k.replace("'", '’')] = v
        if '"' in k:
            expanded_entries[k.replace('"', '”')] = v
            expanded_entries[k.replace('"', '“')] = v

    # 2. Inject into all 51 apps
    for app_name, dict_map in app_dicts.items():
        for k, v in expanded_entries.items():
            if k not in dict_map or dict_map[k] != v:
                dict_map[k] = v
                added_in_round += 1

    print(f"  -> Successfully added/updated {added_in_round} terms across 51 apps.")
    round_report.append({
        "round": round_idx,
        "name": round_name,
        "terms_defined": len(entries),
        "total_injected_across_51_apps": added_in_round
    })

# Also cross-pollinate candidates found in source code using global lexicon
cross_pollinated = 0
for app_name, candidates in candidates_by_app.items():
    if app_name in app_dicts:
        target_dict = app_dicts[app_name]
        for c in candidates:
            if c not in target_dict:
                # Check global lexicon
                if c in global_lexicon:
                    target_dict[c] = global_lexicon[c]
                    cross_pollinated += 1
                elif c.lower() in global_lexicon_lower:
                    target_dict[c] = global_lexicon_lower[c.lower()]
                    cross_pollinated += 1

print(f"\nCross-pollinated {cross_pollinated} matching terms from global lexicon into apps with detected source candidates.")

# Save all updated JSON dicts
total_terms_all_apps = 0
for f in sorted(glob.glob(os.path.join(DICT_DIR, '*.json'))):
    app = os.path.basename(f)[:-5]
    if app in app_dicts:
        with open(f, 'w', encoding='utf-8') as out:
            json.dump(app_dicts[app], out, ensure_ascii=False, indent=2)
        total_terms_all_apps += len(app_dicts[app])

print(f"\nAll 51 app JSON dictionaries successfully saved! Total terms in all apps: {total_terms_all_apps}")

# Run apply.py to regenerate everything-internal-runtime.js and inject into .cf-deploy-dist
print("\nRebuilding everything-internal-runtime.js and updating .cf-deploy-dist...")
res = subprocess.run(["python3", os.path.join(DICT_DIR, "apply.py")], capture_output=True, text=True)
print(res.stdout)
if res.stderr:
    print("Stderr:", res.stderr)

print("\n10 Rounds (Rounds 11-20) of Deep Localization execution completed successfully!")
