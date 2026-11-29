# Security Specification – CRM 300 ARGENTINA

## 1. Data Invariants
1. **Closed Workspace Allowlist**: Only `gbeliera.fqc@gmail.com` (bootstrap admin) and active, email-verified accounts present in `authorized_users` can read or write CRM entities.
2. **No Self-Privilege Escalation**: Non-admin users cannot create, update, or delete `authorized_users`, and cannot mutate `role` in `profiles` to escalate privileges.
3. **Strict Relational Integrity**:
   - `contacts`, `conversations`, `notes` must reference a valid `brand_id` or `investor_id` (and for `notes` comments, a valid `parent_id`).
   - `messages` must reference an existing `conversation_id`.
   - `brand_investors` must reference both an existing `brand_id` and `investor_id`.
4. **Immutable Audit Trail**: `audit_logs` entries require `actor_id == request.auth.uid`, server timestamp `request.time`, and cannot be updated or deleted by any client.
5. **Temporal Integrity & Field Immutability**: `created_at` and `created_by` must equal `request.time` and `request.auth.uid` on creation and remain immutable on updates; `updated_at` must equal `request.time`.

## 2. "Dirty Dozen" Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Brand Read**: `get('/brands/b1')` with `auth == null`.
2. **Unverified Email Spoof**: `get('/brands/b1')` with `auth.token.email == 'gbeliera.fqc@gmail.com'` and `auth.token.email_verified == false`.
3. **Unauthorized Outsider List**: `list('/brands')` as verified user `outsider@example.com` not in `authorized_users` or `member_emails`.
4. **Self-Promotion in Profile**: `update('/profiles/uid2', { role: 'admin' })` by an `invitado` user.
5. **Non-Admin Adding Account**: `create('/authorized_users/u3', { email: 'evil@example.com', role: 'admin', ... })` by an `invitado` user.
6. **Shadow Field Injection**: `create('/brands/b2', { ...validBrand, isVerified: true })` introducing an undeclared field.
7. **ID Poisoning**: `create('/brands/' + 'A'.repeat(200), validBrand)` or `/brands/bad$id`.
8. **Backdated Audit Log**: `create('/audit_logs/a1', { ...validAudit, actor_id: 'other_uid', created_at: pastTimestamp })`.
9. **Audit Tampering**: `update('/audit_logs/a1', { action: 'INSERT' })` or `delete('/audit_logs/a1')`.
10. **Orphaned Message**: `create('/messages/m1', { ...validMessage, conversation_id: 'nonexistent_conv' })`.
11. **Oversized String / Resource Poisoning**: `create('/notes/n1', { ...validNote, content: 'x'.repeat(20000) })`.
12. **Creator Spoofing on Update**: `update('/brands/b1', { created_by: 'other_uid' })`.
