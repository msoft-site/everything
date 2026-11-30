#!/usr/bin/env python3
"""
Deep 10-Round Scanner and Localizer for all 51 apps.
Scans source files across all 51 apps and categorizes potential English leftovers into:
Round 1: 示例初始数据与演示模板 (Mock Data, Sample Projects, Demo Records, Sample Names/Emails/Addresses)
Round 2: 弹窗提示、确认对话框与交互反馈 (Modals, Confirm/Alert Dialogs, Warning Banners, Toast Notifications)
Round 3: 表单输入占位符与输入辅助 (Input Placeholders, Search Hints, Formatting Examples)
Round 4: 表单验证与错误提示信息 (Validation Errors, Required Messages, Failure Alerts)
Round 5: 下拉菜单选项与选择器 (Select/Option Values, Filter Menus, Sort Options, Dropdown Items)
Round 6: 状态标签与优先级标签 (Status, Priority, Category, Tags, Phase, Flags)
Round 7: 空状态与引导提示 (Empty States, No Data Prompts, First-run Guides, Zero-state Illustrations)
Round 8: 快捷键提示与工具栏 Tooltips (Keyboard Shortcuts, Tooltips, aria-label, Title Attributes)
Round 9: 页面角落微文案与表格/图表面板 (Footers, Copyright, Pagination, Table Headers, Sidebar Sections, Sub-tabs, Metadata Stats)
Round 10: 极端边界文案、国际化格式与复杂动态拼装 (Dynamic Template String Patterns, Compound Phrases, Smart Quotes, Fallback Rules)
"""

import os, glob, re, json

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SRC_DIR = os.path.join(ROOT, 'src')
DICT_DIR = os.path.join(ROOT, 'scripts/shared/dict')

# Load all current dictionary entries
app_dicts = {}
for f in sorted(glob.glob(os.path.join(DICT_DIR, '*.json'))):
    app_name = os.path.basename(f)[:-5]
    app_dicts[app_name] = json.load(open(f, encoding='utf-8'))

all_keys = set()
for d in app_dicts.values():
    all_keys.update(d.keys())
    all_keys.update([k.lower() for k in d.keys()])

print(f"Loaded {len(app_dicts)} app dictionaries with {len(all_keys)} keys total.")
