#!/usr/bin/env python3
"""
Execute 10 Rounds of Deep Localization for all 51 Apps.
Categorized into:
Round 1: 示例初始数据与演示模板 (Mock data, sample projects, demo records, sample names/emails/addresses)
Round 2: 弹窗提示、确认对话框与交互反馈 (Modals, confirm/alert dialogs, warning banners, toast notifications)
Round 3: 表单输入占位符与输入辅助 (Input placeholders, search hints, formatting examples)
Round 4: 表单验证与错误提示信息 (Validation errors, required messages, failure alerts)
Round 5: 下拉菜单选项与选择器 (Select/option values, filter menus, sort options, dropdown items)
Round 6: 状态标签与优先级标签 (Status, priority, category, tags, phase, flags)
Round 7: 空状态与引导提示 (Empty states, no data prompts, first-run guides, zero-state illustrations)
Round 8: 快捷键提示与工具栏 Tooltips (Keyboard shortcuts, tooltips, aria-label, title attributes)
Round 9: 页面角落微文案与表格/图表面板 (Footers, copyright, pagination, table headers, sidebar sections, sub-tabs, metadata stats)
Round 10: 极端边界文案、国际化格式与复杂动态拼装 (Dynamic template patterns, compound phrases, smart quotes, fallback rules)
"""

import os, glob, re, json, subprocess

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
DICT_DIR = os.path.join(ROOT, 'scripts/shared/dict')
SRC_DIR = os.path.join(ROOT, 'src')
PATTERNS_FILE = os.path.join(DICT_DIR, 'patterns.js')

# Load all 51 apps
all_apps = sorted([d for d in os.listdir(SRC_DIR) if os.path.isdir(os.path.join(SRC_DIR, d)) and os.path.exists(os.path.join(SRC_DIR, d, 'package.json'))])
print(f"Total apps: {len(all_apps)}")

# Round 1: 示例初始数据与演示模板
ROUND_1_MOCK_DATA = {
    # Names & Persons
    "John Doe": "张伟", "Jane Smith": "李娜", "Alice Johnson": "王芳", "Bob Brown": "刘强",
    "Charlie Davis": "陈杰", "Emma Wilson": "杨洋", "Michael Scott": "赵敏", "Dwight Schrute": "孙磊",
    "Jim Halpert": "周涛", "Pam Beesly": "吴婷", "Sarah Connor": "郑毅", "Alex Morgan": "王小明",
    "David Miller": "李小华", "Chris Taylor": "张三", "Jordan Lee": "李四", "Taylor Swift": "王五",
    "Bruce Wayne": "赵六", "Clark Kent": "钱七", "Tony Stark": "孙八", "Peter Parker": "周九",
    "John Appleseed": "张三丰", "Jane Doe": "李雪", "Robert Johnson": "罗华", "Emily Davis": "戴敏",
    "Daniel White": "白洁", "Olivia Martin": "马丽", "James Wilson": "魏建国", "Sophia Taylor": "谭雅",
    "William Brown": "黄志刚", "Mia Anderson": "安琪", "Lucas Thomas": "唐勇", "Charlotte Jackson": "蒋欣",
    "Alexander Harris": "韩雷", "Amelia Clark": "崔婷", "Benjamin Lewis": "刘本", "Evelyn Robinson": "罗文",

    # Companies & Organizations
    "Acme Corp": "鼎盛科技有限公司", "Acme Corporation": "鼎盛集团", "Acme Inc": "鼎盛实业",
    "Globex": "环球实业", "Globex Corporation": "环球集团", "Initech": "创新软件科技",
    "Umbrella Corp": "保护伞集团", "Stark Industries": "斯塔克工业", "Wayne Enterprises": "韦恩实业",
    "Hooli": "互联未来科技", "Pied Piper": "魔笛智能科技", "Massive Dynamic": "先锋动力集团",
    "Cyberdyne Systems": "赛博系统科技", "Sample Company": "示例科技有限公司", "Demo Org": "演示机构",
    "Example Inc": "范例科技股份有限公司", "Example Corp": "范例实业有限公司", "Demo Corporation": "演示集团",
    "Contoso Ltd": "康拓索有限公司", "Fabrikam Inc": "法布里康科技", "Northwind Traders": "北风贸易",
    "Adventure Works": "探索工坊", "Tailspin Toys": "旋风玩具实业", "Wingtip Toys": "飞翼玩具",

    # Addresses & Locations
    "123 Main St": "中关村大街1号", "456 Elm St": "创新创业大厦456室", "789 Oak Ave": "高新技术开发区789号",
    "100 Market St": "金融大街100号", "200 Broadway": "科技大道200号", "500 Pine St": "松柏路500号",
    "New York, NY": "北京市海淀区", "San Francisco, CA": "上海市浦东新区", "London, UK": "深圳市南山区",
    "Tokyo, Japan": "广州市天河区", "Austin, TX": "杭州市西湖区", "Seattle, WA": "成都市高新区",
    "Boston, MA": "武汉市东湖高新区", "Chicago, IL": "南京市雨花台区",

    # Email templates
    "john.doe@example.com": "zhangwei@example.cn", "jane.smith@example.com": "lina@example.cn",
    "contact@example.com": "contact@example.cn", "support@example.com": "support@example.cn",
    "info@example.com": "info@example.cn", "sales@example.com": "sales@example.cn",
    "admin@example.com": "admin@example.cn", "billing@example.com": "billing@example.cn",
    "help@example.com": "help@example.cn", "service@example.com": "service@example.cn",

    # Projects & Work Items
    "Untitled Project": "未命名项目", "Sample Project": "示例项目", "Default Project": "默认项目",
    "Demo Project": "演示工程", "My First Project": "我的第一个项目", "Test Project": "测试项目",
    "Demo Board": "演示看板", "Untitled Document": "未命名文档", "Sample Document": "示例文档",
    "New Presentation": "新建演示文稿", "Sample Presentation": "示例文稿", "Untitled Sheet": "未命名工作表",
    "Sample Sheet": "示例工作表", "Sample Invoice": "示例发票", "Sample Contract": "示例合同",
    "Demo Lead": "演示线索", "Demo Opportunity": "演示商机", "Sample Contact": "示例联系人",
    "Demo Task": "演示任务", "Sample Task": "示例任务", "Sample Track": "示例音轨",
    "Sample Song": "示例乐曲", "Sample Circuit": "示例电路", "Demo 3D Scene": "演示三维场景",
    "Sample CAD Drawing": "示例CAD图纸", "Sample Rental Property": "示例出租房产",
    "Sample Vehicle": "示例车队车辆", "Sample Employee": "示例员工档案", "Sample Applicant": "示例应聘者",
    "Sample Ticket": "示例工单", "Sample Inventory Item": "示例库存物资", "Sample Note": "示例便签",
    "Demo Survey": "演示问卷调查", "Sample Shift": "示例排班班次", "Sample Timesheet": "示例工时记录",
    "Welcome to Everything": "欢迎使用 Everything 软件中心",
    "Getting Started Guide": "快速上手入门指南", "Project Roadmap": "项目研发路线图",
    "Q1 Financial Report": "第一季度财务收支报告", "Q2 Marketing Strategy": "第二季度市场营销策略",
    "Q3 Product Launch": "第三季度产品发布计划", "Q4 Annual Review": "第四季度年度工作总结",
    "Website Redesign": "官方网站改版项目", "Mobile App Development": "移动应用开发工程",
    "Cloud Infrastructure Migration": "云原生基础设施迁移项目", "Customer Feedback Survey": "客户满意度问卷调研",
    "Design System Guidelines": "设计系统规范指南", "Team Meeting Notes": "团队周会备忘录",
    "Office Supplies Inventory": "办公耗材物资库存明细", "Legal Service Agreement": "法律服务协议范本"
}

# Round 2: 弹窗提示、确认对话框与交互反馈
ROUND_2_MODALS_AND_DIALOGS = {
    "Are you sure?": "您确定吗？",
    "Are you sure you want to delete this?": "您确定要删除此项吗？",
    "Are you sure you want to proceed?": "您确定要继续操作吗？",
    "Are you sure you want to discard unsaved changes?": "您确定要放弃未保存的修改吗？",
    "Are you sure you want to clear all data?": "您确定要清空所有数据吗？",
    "Are you sure you want to reset all settings?": "您确定要重置所有设置吗？",
    "Are you sure you want to remove this item?": "您确定要移除该项目吗？",
    "Are you sure you want to leave this page?": "您确定要离开此页面吗？",
    "Confirm Action": "确认操作", "Confirm Deletion": "确认删除", "Confirm Removal": "确认移除",
    "Confirm Reset": "确认重置", "Confirm Save": "确认保存", "Confirm Discard": "确认放弃",
    "Warning: This action cannot be undone.": "警告：此操作不可撤销。",
    "This action is irreversible.": "此操作无法逆转。",
    "All unsaved progress will be permanently lost.": "所有未保存的进度都将永久丢失。",
    "Delete permanently": "永久删除", "Save before closing": "关闭前保存",
    "Do you want to save before leaving?": "离开前是否保存所做的修改？",
    "Unsaved changes will be lost.": "未保存的更改将会丢失。",
    "Changes saved successfully.": "更改已成功保存。",
    "Saved successfully!": "保存成功！", "Save failed.": "保存失败。",
    "Failed to save changes.": "保存更改失败。",
    "Copied to clipboard!": "已复制到剪贴板！", "Copy failed.": "复制失败。",
    "Export completed successfully.": "导出已成功完成。",
    "Import completed successfully.": "导入已成功完成。",
    "Upload successful.": "上传成功。", "Download started.": "下载已开始。",
    "Connection established.": "连接已建立。", "Connection lost.": "连接已断开。",
    "Please confirm your choice.": "请确认您的选择。",
    "Operation completed successfully.": "操作已顺利完成。",
    "An unexpected error occurred.": "发生了意外错误。",
    "Something went wrong. Please try again.": "出现异常，请稍后重试。",
    "Action completed": "操作已完成", "Success!": "操作成功！",
    "Notice": "通知提示", "Information": "详细信息", "Alert": "系统提醒",
    "Prompt": "输入提示", "Confirmation": "操作确认",
    "Discard changes": "放弃修改", "Keep editing": "继续编辑",
    "Don't save": "不保存", "Save and continue": "保存并继续",
    "Overwrite existing file?": "是否覆盖已有文件？",
    "A file with this name already exists. Do you want to overwrite it?": "已存在同名文件。是否确认覆盖？"
}

# Round 3: 表单输入占位符与输入辅助
ROUND_3_PLACEHOLDERS_AND_HINTS = {
    "Search...": "搜索...", "Search items...": "搜索项目...", "Search contacts...": "搜索联系人...",
    "Search files...": "搜索文件...", "Search projects...": "搜索工程...", "Search notes...": "搜索便签...",
    "Search channels...": "搜索频道...", "Search messages...": "搜索消息...", "Search documents...": "搜索文档...",
    "Search employees...": "搜索员工...", "Search products...": "搜索商品...", "Search customers...": "搜索客户...",
    "Search invoices...": "搜索发票...", "Search transactions...": "搜索交易明细...", "Search templates...": "搜索模板...",
    "Search by keyword...": "按关键词搜索...", "Filter by name...": "按名称筛选...",
    "Filter by category...": "按类别筛选...", "Filter by status...": "按状态筛选...",
    "Filter by date...": "按日期筛选...", "Filter by author...": "按创建者筛选...",
    "Filter results...": "筛选搜索结果...", "Type to filter...": "输入文字以筛选...",
    "Enter project name...": "输入项目名称...", "Enter document title...": "输入文档标题...",
    "Enter title...": "输入标题...", "Enter description...": "输入详细描述...",
    "Enter email address...": "输入电子邮箱...", "Enter full name...": "输入完整姓名...",
    "Enter phone number...": "输入电话号码...", "Enter address...": "输入详细地址...",
    "Enter website URL...": "输入网站链接...", "Enter URL...": "输入网页链接...",
    "Enter tags (comma separated)...": "输入标签（以逗号分隔）...", "Enter keywords...": "输入关键词...",
    "Type a message...": "输入新消息...", "Type a comment...": "撰写评论回复...",
    "Add a note...": "添加备忘笔记...", "Add a comment...": "添加一条评论...",
    "Write something...": "在此书写内容...", "Write a reply...": "编写回复...",
    "Leave a note...": "留下附言说明...", "Leave a message...": "在此留言...",
    "Optional description": "可选描述说明", "No description provided": "未提供描述",
    "Select an option...": "请选择一项...", "Select category...": "选择分类...",
    "Select status...": "选择状态...", "Select priority...": "选择优先级...",
    "Choose a file...": "选取本地文件...", "Choose date...": "选择日期...",
    "Choose time...": "选择时间...", "e.g. Acme Corp": "例如：鼎盛科技有限公司",
    "e.g. John Doe": "例如：张伟", "e.g. 192.168.1.1": "例如：192.168.1.1",
    "e.g. https://example.com": "例如：https://example.cn", "YYYY-MM-DD": "年-月-日",
    "MM/DD/YYYY": "月/日/年", "HH:MM:SS": "时:分:秒", "Drop files here or click to upload": "拖拽文件至此或点击上传",
    "Paste image or URL here...": "粘贴图片或网址链接至此...", "Enter formula or value...": "输入公式或数值..."
}

# Round 4: 表单验证与错误提示信息
ROUND_4_VALIDATION_ERRORS = {
    "This field is required.": "此字段为必填项。", "This field cannot be empty.": "此输入项不能为空。",
    "Please enter a valid email address.": "请输入有效的电子邮箱地址。",
    "Please enter a valid phone number.": "请输入有效的电话号码。",
    "Please enter a valid URL.": "请输入有效的网址链接（如 https://...）。",
    "Password must be at least 8 characters.": "密码长度至少需要 8 个字符。",
    "Passwords do not match.": "两次输入的密码不一致。",
    "Value must be greater than 0.": "输入的数值必须大于 0。",
    "Value must be a valid number.": "请输入有效的合规数字。",
    "Date cannot be in the past.": "选择的日期不能早于当前时间。",
    "End date must be after start date.": "结束日期必须晚于起始日期。",
    "File size exceeds limit.": "文件大小超出允许的上限。",
    "Unsupported file format.": "不支持该文件格式，请转换后重试。",
    "Network request failed.": "网络请求失败，请检查连接。",
    "Server error occurred.": "服务端响应异常，请稍后重试。",
    "Failed to load resource.": "加载资源失败。",
    "Please select at least one option.": "请至少勾选一个有效选项。",
    "Maximum character limit exceeded.": "已超出最大允许字符长度限制。",
    "Invalid input format.": "输入内容格式有误，请核对。",
    "Duplicate name already exists.": "已存在相同名称，请使用其他名称。",
    "Permission denied.": "权限不足，无法执行该操作。",
    "Unable to save data.": "无法保存数据，请检查存储权限。",
    "Invalid date format.": "日期格式不正确。", "Invalid time format.": "时间格式不正确。",
    "Field contains illegal characters.": "输入内容包含非法字符。",
    "Value out of acceptable range.": "数值超出合理取值范围。"
}

# Round 5: 下拉菜单选项与选择器
ROUND_5_DROPDOWN_OPTIONS = {
    "Sort by:": "排序方式：", "Sort by": "排序方式", "Sort by Date": "按日期排序",
    "Sort by Name": "按名称排序", "Sort by Size": "按文件大小排序", "Sort by Type": "按类型排序",
    "Sort by Priority": "按优先级排序", "Sort by Status": "按状态排序",
    "Sort by Created Date": "按创建时间排序", "Sort by Last Modified": "按修改时间排序",
    "Ascending": "升序排列", "Descending": "降序排列",
    "Oldest first": "最早优先", "Newest first": "最新优先",
    "Alphabetical (A-Z)": "首字母升序 (A-Z)", "Alphabetical (Z-A)": "首字母降序 (Z-A)",
    "Highest first": "从高到低", "Lowest first": "从低到高",
    "All Categories": "全部类别", "All Statuses": "全部状态", "All Types": "全部类型",
    "All Users": "全部人员", "All Projects": "全部项目", "All Channels": "所有频道",
    "All Priorities": "全部优先级", "All Departments": "所有部门",
    "Show all": "显示全部", "Show active only": "仅显示活跃项", "Show archived": "显示归档项",
    "Show completed": "显示已完成项", "Show hidden": "显示隐藏内容",
    "View as Grid": "网格视图", "View as List": "列表视图", "View as Kanban": "看板视图",
    "View as Calendar": "日历视图", "View as Timeline": "时间线视图", "View as Gantt": "甘特图视图",
    "Compact view": "紧凑视图", "Comfortable view": "宽松视图", "Card view": "卡片视图",
    "Table view": "表格视图", "Split view": "分屏视图", "Full view": "完整视图"
}

# Round 6: 状态标签与优先级标签
ROUND_6_STATUS_AND_PRIORITY = {
    # Statuses
    "In Progress": "进行中", "In progress": "进行中", "Under Review": "审核中",
    "Pending Approval": "待审批", "Approved": "已通过", "Rejected": "已拒绝",
    "Declined": "已退回", "Postponed": "已推迟", "On Hold": "已挂起",
    "Cancelled": "已取消", "Canceled": "已取消", "Scheduled": "已排期",
    "Dispatched": "已派工", "In Transit": "运输途中", "Delivered": "已送达",
    "Returned": "已退回", "Unpaid": "未付款", "Partially Paid": "部分付款",
    "Paid in Full": "已付全款", "Overdue": "已逾期", "Refunded": "已退款",
    "Active Account": "活跃账户", "Inactive Account": "休眠账户", "Suspended": "已暂停",
    "Archived Record": "归档记录", "Published Post": "已发布文章", "Draft Post": "草稿内容",
    "Open Ticket": "未结工单", "Resolved Ticket": "已解决工单", "Closed Ticket": "已关闭工单",
    "Online Status": "在线状态", "Offline Status": "离线状态", "Away Status": "离开状态",
    "Busy Status": "忙碌状态", "Do Not Disturb Status": "请勿打扰状态",

    # Priorities
    "Urgent Priority": "紧急", "Critical Priority": "严重", "High Priority": "高优先级",
    "Medium Priority": "中优先级", "Low Priority": "低优先级", "Lowest Priority": "极低",
    "Highest Priority": "最高优先级", "Normal Priority": "普通优先级",

    # Tags & Phases
    "Planning Phase": "规划阶段", "Development Phase": "开发阶段",
    "Testing Phase": "测试阶段", "Deployment Phase": "部署阶段",
    "Maintenance Phase": "维护阶段", "Completed Phase": "完成阶段",
    "Milestone": "关键里程碑", "Deliverable": "交付物", "Blocker": "阻碍事项",
    "Bug Fix": "缺陷修复", "Feature Request": "功能需求", "Documentation Task": "文档编制",
    "Design Task": "界面设计", "Research Task": "技术调研"
}

# Round 7: 空状态与引导提示
ROUND_7_EMPTY_STATES = {
    "No items found": "未找到相关项目", "No items yet": "暂无任何项目",
    "No records found": "未检索到匹配记录", "No data available": "暂无可用数据",
    "Nothing to display": "暂无可显示内容", "No messages yet": "暂无任何新消息",
    "No conversations yet": "暂无会话记录", "No notifications": "暂无新系统通知",
    "No files uploaded": "尚未上传任何文件", "No search results": "未搜索到匹配结果",
    "No matching results found": "未找到符合条件的匹配项",
    "Try adjusting your search or filters": "请尝试调整搜索关键词或重置筛选条件",
    "Get started by creating your first item": "立即创建您的第一个项目开启工作",
    "Click the '+' button to add an item": "点击“+”号按钮添加新项",
    "Create your first project to get started": "创建首个工程项目，体验全套功能",
    "Start by adding a contact": "添加首个联系人开始管理通讯录",
    "Your inbox is empty": "您的收件箱空空如也",
    "All caught up!": "全部事项已处理完毕！", "No tasks due today": "今日暂无到期任务",
    "Drop files here or click to browse": "拖拽文件至此区域，或点击浏览本地文件",
    "No activity recorded yet": "暂无操作记录明细",
    "Start exploring templates": "浏览丰富模板库快速开工",
    "Nothing here yet": "此处暂无内容",
    "No events scheduled": "暂无安排任何日程活动",
    "No transactions recorded": "暂无记账交易流水",
    "No expenses logged": "暂无报销支出凭证",
    "No vehicles registered": "暂无登记车队车辆",
    "No inventory items found": "库存物资目录为空"
}

# Round 8: 快捷键提示与工具栏 Tooltips
ROUND_8_SHORTCUTS_AND_TOOLTIPS = {
    "Press Enter to submit": "按 Enter 键提交", "Press Esc to cancel": "按 Esc 键取消",
    "Press Tab to navigate": "按 Tab 键切换焦点", "Press Ctrl+S to save": "按 Ctrl+S 保存",
    "Press Ctrl+Z to undo": "按 Ctrl+Z 撤销", "Press Ctrl+Y to redo": "按 Ctrl+Y 重做",
    "Press Ctrl+F to search": "按 Ctrl+F 查找", "Press / to search": "按 / 键快速搜索",
    "Click to copy": "点击复制", "Click to edit": "点击进行编辑", "Click to delete": "点击删除",
    "Click to expand": "点击展开", "Click to collapse": "点击折叠",
    "Toggle sidebar": "切换侧边栏展开/收起", "Toggle fullscreen": "切换全屏显示",
    "Toggle dark mode": "切换深色/浅色外观", "Toggle grid": "显示/隐藏网格线",
    "Toggle snap to grid": "对齐到网格开启/关闭", "Toggle rulers": "显示/隐藏标尺",
    "Zoom in (+)": "放大 (+)", "Zoom out (-)": "缩小 (-)",
    "Reset zoom (Ctrl+0)": "重置缩放比例 (Ctrl+0)", "Fit to screen": "自适应画幅适应屏幕",
    "Actual size (100%)": "实际原始尺寸 (100%)", "Previous page": "上一页",
    "Next page": "下一页", "First page": "第一页", "Last page": "最后一页",
    "Play / Pause (Space)": "播放 / 暂停 (空格键)", "Mute / Unmute (M)": "静音 / 恢复声音 (M键)",
    "Skip forward": "快进播放", "Skip backward": "倒退快退",
    "Rotate clockwise (90°)": "顺时针旋转 (90°)", "Rotate counterclockwise (90°)": "逆时针旋转 (90°)",
    "Flip horizontal": "水平翻转镜像", "Flip vertical": "垂直翻转镜像",
    "Bring to front": "置于顶层", "Send to back": "置于底层",
    "Bring forward": "上移一层", "Send backward": "下移一层",
    "Lock layer": "锁定图层", "Unlock layer": "解锁图层",
    "Hide layer": "隐藏图层", "Show layer": "显示图层",
    "Group elements (Ctrl+G)": "组合所选对象 (Ctrl+G)", "Ungroup elements (Ctrl+Shift+G)": "解散对象组合 (Ctrl+Shift+G)"
}

# Round 9: 页面角落微文案与表格/图表面板
ROUND_9_FOOTERS_AND_METADATA = {
    "All rights reserved": "版权所有 保留一切权利", "All Rights Reserved": "版权所有 保留一切权利",
    "Terms of Service": "服务条款与协议", "Privacy Policy": "隐私权保护政策",
    "Documentation": "官方使用文档", "Help & Support": "帮助与客户支持",
    "Feedback": "意见与建议反馈", "Report an issue": "报告系统异常问题",
    "Showing 1 of 10": "显示第 1 项 / 共 10 项",
    "Items per page:": "每页显示项数：", "Jump to page:": "跳转至页码：",
    "Total count:": "数据统计总量：", "Total records:": "记录总笔数：",
    "Created at": "创建时间", "Updated at": "更新时间", "Last modified": "最后修改时间",
    "File size": "文件大小", "Dimensions": "分辨率规格", "Resolution": "分辨率精度",
    "Format": "文件格式", "Encoding": "字符编码格式", "Author": "创作者",
    "Owner": "所有者", "Assignee": "指派负责人", "Due date": "截止日期",
    "Created by": "创建人员", "Last active": "最后在线时间", "Operations": "操作功能",
    "Summary": "内容概览", "History": "变更历史记录", "Audit log": "系统审计日志",
    "Activity feed": "实时动态流", "System Info": "运行环境信息", "Storage Used": "已用存储容量",
    "Cloud Sync Status": "本地存储同步状态", "Everything Suite": "Everything 综合软件套件"
}

# Round 10: 极端边界文案、国际化格式与复杂动态拼装
ROUND_10_DYNAMIC_PATTERNS = {
    "just now": "刚刚", "yesterday": "昨天", "tomorrow": "明天", "today": "今天",
    "1 minute ago": "1 分钟前", "5 minutes ago": "5 分钟前", "10 minutes ago": "10 分钟前",
    "15 minutes ago": "15 分钟前", "30 minutes ago": "30 分钟前", "1 hour ago": "1 小时前",
    "2 hours ago": "2 小时前", "1 day ago": "1 天前", "2 days ago": "2 天前",
    "1 week ago": "1 周前", "2 weeks ago": "2 周前", "1 month ago": "1 个月前",
    "in 1 minute": "1 分钟后", "in 5 minutes": "5 分钟后", "in 1 hour": "1 小时后",
    "in 1 day": "1 天后", "in 1 week": "1 周后",
    "0 bytes": "0 字节", "1 item selected": "已选择 1 项", "0 items selected": "未选择任何项",
    "Select All": "全选所有", "Deselect All": "取消全选", "Invert Selection": "反向选择",
    "Clear All": "全部清空", "Reset to Defaults": "重置为系统默认值",
    "Apply Changes": "应用所有更改", "Discard All Changes": "丢弃全部未保存修改",
    "Loading, please wait...": "正在加载中，请稍候...",
    "Saving, please wait...": "正在保存数据，请稍候...",
    "Processing request...": "正在处理请求，请稍候...",
    "Exporting, please wait...": "正在导出文件，请稍候...",
    "Importing, please wait...": "正在导入数据，请稍候..."
}

ALL_ROUNDS = [
    ("Round 1: 示例初始数据与演示模板", ROUND_1_MOCK_DATA),
    ("Round 2: 弹窗提示、确认对话框与交互反馈", ROUND_2_MODALS_AND_DIALOGS),
    ("Round 3: 表单输入占位符与输入辅助", ROUND_3_PLACEHOLDERS_AND_HINTS),
    ("Round 4: 表单验证与错误提示信息", ROUND_4_VALIDATION_ERRORS),
    ("Round 5: 下拉菜单选项与选择器", ROUND_5_DROPDOWN_OPTIONS),
    ("Round 6: 状态标签与优先级标签", ROUND_6_STATUS_AND_PRIORITY),
    ("Round 7: 空状态与引导提示", ROUND_7_EMPTY_STATES),
    ("Round 8: 快捷键提示与工具栏 Tooltips", ROUND_8_SHORTCUTS_AND_TOOLTIPS),
    ("Round 9: 页面角落微文案与表格/图表面板", ROUND_9_FOOTERS_AND_METADATA),
    ("Round 10: 极端边界文案、国际化格式与复杂动态拼装", ROUND_10_DYNAMIC_PATTERNS)
]

print("=================================================================")
print("Starting 10 Rounds of Deep Localization Injection...")
print("=================================================================")

# Load existing JSON dicts
app_json_files = sorted(glob.glob(os.path.join(DICT_DIR, '*.json')))
app_data = {}
for f in app_json_files:
    app_name = os.path.basename(f)[:-5]
    loaded = json.load(open(f, encoding='utf-8'))
    if isinstance(loaded, dict):
        app_data[app_name] = loaded

round_stats = []

for round_idx, (round_name, entries) in enumerate(ALL_ROUNDS, 1):
    added_in_round = 0
    print(f"\nExecuting {round_name} ({len(entries)} candidate terms)...")
    
    # Inject into each app's dictionary
    for app_name, dict_map in app_data.items():
        for k, v in entries.items():
            if k not in dict_map or dict_map[k] != v:
                dict_map[k] = v
                added_in_round += 1
            # Add base variants (without punctuation)
            for suf in ('.', '。', '!', '！', '?', '？', ':', '：', '...', '…', ',', '，'):
                if k.endswith(suf):
                    base_k = k[:-len(suf)].rstrip()
                    base_v = v
                    for vsuf in ('.', '。', '!', '！', '?', '？', ':', '：', '...', '…', ',', '，'):
                        if base_v.endswith(vsuf):
                            base_v = base_v[:-len(vsuf)].rstrip()
                            break
                    if base_k and (base_k not in dict_map or dict_map[base_k] != base_v):
                        dict_map[base_k] = base_v
                        added_in_round += 1
            # Add smart quote variants
            if "'" in k:
                dict_map[k.replace("'", '’')] = v
            if '"' in k:
                dict_map[k.replace('"', '”')] = v

    print(f"  -> Added/Updated {added_in_round} entries across all 51 apps.")
    round_stats.append({
        "round": round_idx,
        "name": round_name,
        "terms_defined": len(entries),
        "total_injected_across_apps": added_in_round
    })

# Save all updated JSON dicts
for f in app_json_files:
    app_name = os.path.basename(f)[:-5]
    if app_name in app_data:
        with open(f, 'w', encoding='utf-8') as out:
            json.dump(app_data[app_name], out, ensure_ascii=False, indent=2)

print("\nAll 51 app JSON dictionaries successfully updated!")

# Update patterns.js for Round 10 complex regex patterns if needed
patterns_content = open(PATTERNS_FILE, encoding='utf-8').read()
new_patterns = """
  // Round 10 Added: Relative time patterns (X minutes ago, X hours ago, etc.)
  (s) => {
    const m = s.match(/^(\\d+)\\s+(seconds?|minutes?|hours?|days?|weeks?|months?|years?)\\s+ago$/i);
    if (!m) return null;
    const n = m[1];
    const u = m[2].toLowerCase();
    const uMap = {
      second: '秒前', seconds: '秒前', minute: '分钟前', minutes: '分钟前',
      hour: '小时前', hours: '小时前', day: '天前', days: '天前',
      week: '周前', weeks: '周前', month: '个月前', months: '个月前',
      year: '年前', years: '年前'
    };
    return n + ' ' + (uMap[u] || u);
  },
  // Round 10 Added: In X time patterns (in X minutes, in X hours, etc.)
  (s) => {
    const m = s.match(/^in\\s+(\\d+)\\s+(seconds?|minutes?|hours?|days?|weeks?|months?|years?)$/i);
    if (!m) return null;
    const n = m[1];
    const u = m[2].toLowerCase();
    const uMap = {
      second: '秒后', seconds: '秒后', minute: '分钟后', minutes: '分钟后',
      hour: '小时后', hours: '小时后', day: '天后', days: '天后',
      week: '周后', weeks: '周后', month: '个月后', months: '个月后',
      year: '年后', years: '年后'
    };
    return n + ' ' + (uMap[u] || u);
  },
  // Round 10 Added: Selection counts (X of Y selected, X selected)
  (s) => {
    const m = s.match(/^(\\d+)\\s+of\\s+(\\d+)\\s+selected$/i);
    if (m) return '已选择 ' + m[1] + ' / ' + m[2] + ' 项';
    const m2 = s.match(/^(\\d+)\\s+selected$/i);
    if (m2) return '已选择 ' + m2[1] + ' 项';
    return null;
  },
  // Round 10 Added: "Showing X-Y of Z items"
  (s) => {
    const m = s.match(/^Showing\\s+(\\d+)(?:-(\\d+))?\\s+of\\s+(\\d+)(?:\\s+items?)?$/i);
    if (!m) return null;
    return m[2] ? ('显示第 ' + m[1] + '-' + m[2] + ' 项 / 共 ' + m[3] + ' 项') : ('显示第 ' + m[1] + ' 项 / 共 ' + m[3] + ' 项');
  },
  // Round 10 Added: "Page X of Y"
  (s) => {
    const m = s.match(/^Page\\s+(\\d+)\\s+of\\s+(\\d+)$/i);
    if (!m) return null;
    return '第 ' + m[1] + ' 页 / 共 ' + m[2] + ' 页';
  },
  // Round 10 Added: Action + Item pattern: "Delete <name>", "Edit <name>", etc.
  (s, t) => {
    const m = s.match(/^(Delete|Edit|Copy|Duplicate|Rename|Remove|Add|Create|View|Download|Upload|Share|Open|Close)\\s+(.+)$/i);
    if (!m) return null;
    const act = m[1].toLowerCase();
    const rest = m[2];
    const actMap = {
      delete: '删除', edit: '编辑', copy: '复制', duplicate: '创建副本', rename: '重命名',
      remove: '移除', add: '添加', create: '创建', view: '查看', download: '下载',
      upload: '上传', share: '分享', open: '打开', close: '关闭'
    };
    const translatedRest = t(rest) || rest;
    return (actMap[act] || act) + ' ' + translatedRest;
  },
"""

if "Round 10 Added:" not in patterns_content:
    patterns_content = patterns_content.replace("const EXTRA_PATTERNS = [", "const EXTRA_PATTERNS = [" + new_patterns)
    with open(PATTERNS_FILE, 'w', encoding='utf-8') as out:
        out.write(patterns_content)
    print("Updated patterns.js with Round 10 dynamic pattern matchers!")

# Run apply.py to regenerate everything-internal-runtime.js and inject into .cf-deploy-dist
print("\nRebuilding everything-internal-runtime.js and deploying to all 51 apps via apply.py...")
res = subprocess.run(["python3", os.path.join(DICT_DIR, "apply.py")], capture_output=True, text=True)
print(res.stdout)
if res.stderr:
    print("Stderr:", res.stderr)

print("10 Rounds of Deep Localization complete!")
