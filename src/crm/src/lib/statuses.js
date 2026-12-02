/**
 * The small fixed vocabularies the whole app shares: where a person sits
 * with you, and the kinds of touch you can log. Kept apart from the store
 * so the CSV and reporting layers can read them without importing the
 * data layer they feed.
 */
export const CONTACT_STATUSES = [
  { value: 'lead', label: '潜在线索' },
  { value: 'active', label: '沟通中' },
  { value: 'customer', label: '已成交客户' },
  { value: 'lost', label: '已失联' },
];

/** The kinds of touch that can be logged against a record. */
export const ACTIVITY_TYPES = [
  { value: 'meeting', label: '会议', icon: 'video' },
  { value: 'call', label: '电话', icon: 'phone' },
  { value: 'email', label: '邮件', icon: 'mail' },
  { value: 'note', label: '备注', icon: 'note' },
];

/** The type record for an id; an unknown one reads as a note. */
export function activityTypeInfo(type) {
  return ACTIVITY_TYPES.find((t) => t.value === type) || ACTIVITY_TYPES[3];
}
