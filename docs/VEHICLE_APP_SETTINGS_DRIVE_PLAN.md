# แผนปรับปรุงระบบ Vehicle App v2.1 — หน้าตั้งค่าระบบ & Google Drive Bridge

> **เป้าหมาย:** `f:\STB System\Vehicle App` (`https://vehicle-stb.pages.dev`, commit `a4c967f`)  
> **Interactive HTML Plan:** `docs/pipeline/PIPE-20261130-settings-drive-bridge-plan/interactive_plan.html`

## 1. สาเหตุ `"Failed to fetch"` บนแท็บ Google Drive Bridge
- **ฝั่ง GAS (4 สาเหตุที่ Google ไม่ส่ง CORS header):** (1) Deploy `Code.gs` v1.0 ที่ไม่มี `doGet`, (2) `Who has access` ≠ `Anyone`, (3) ลิงก์ `/exec` ผิดหรือ Deployment ถูกลบ/Archive (404 HTML), (4) ยังไม่ Authorize สิทธิ์ `DriveApp`
- **ฝั่งโค้ด Vehicle App (7 จุด: 2A–2G):** `verifyBridgePing` ขาด `POST` fallback, `testFolderLink` รวม `GET`/`POST` ใน `try` เดียวกันและเขียนทับ Error จริงของ Portal SSO ด้วยข้อความ upload validation, พ่น `"Failed to fetch"` ดิบไม่มีคำแนะนำภาษาไทย, `uploadFile()` ขาดคีย์ `base64`/`filename` และ fallback `folderId` เป็น Root Folder ID, แก้ GAS URL ไม่รีเซ็ตผลตรวจโฟลเดอร์, เปลี่ยนแท็บแล้ว Unmount ล้างข้อมูล

## 2. โครงสร้างซับโฟลเดอร์ 2 ชั้น
- `Root Folder` → **ชั้นที่ 1: `ทะเบียนรถ / หมายเลขใบอนุญาต`** (แปลง `/` → `-` เช่น `กท.1234-2569`, ข้ามโฟลเดอร์ในถังขยะ `!isTrashed()`) → **ชั้นที่ 2: `วันเดือนปี ที่บันทึกข้อมูล`** (`Asia/Bangkok` พ.ศ.) → `ไฟล์แนบ`
- อัปเกรด `docs/gas-drive-bridge/Code.gs` (v2.1.0) และ `Portal SSO-VR/gas/DriveStorageBridge.gs` (v2.8.0) ให้รองรับ `subFolderPath` 2 ชั้น + Depth-3 containment + คืน `folderId` จริง

## 3. รายการซ่อมทุกคำสั่งและทุกฟิลด์ในหน้า `/settings` ทั้ง 5 แท็บ
- **Tab 1 (`ตั้งค่าทั่วไป & แจ้งเตือน`):** 1A ไม่กลืน error `refreshVehicleStatuses`, 1B normalize `default_theme` + ปุ่มนำมาใช้ทันที, 1C บังคับฟิลด์ข้อความสำคัญไม่ว่าง, 1D แก้ sticky dirty-guard, 1E fallback catalog 12 คีย์ + ส่ง `description`/`setting_group` + invalidate `schemaHealth`, 1F error/retry + ปุ่มยกเลิกการแก้ไข
- **Tab 2 (`Google Drive Bridge`):** แก้ 2A–2G + คง state แท็บด้วย CSS + คู่มือ Deploy GAS v2.1.0 + ปุ่มทดสอบทั้งหมด
- **Tab 3 (`ประเภทยานพาหนะ`):** 3A error/retry, 3B แก้ `saveVehicleType` ล้าง `is_default` ก่อน fail + `translatePgError` แยก `uq_vehicle_types_single_default`, 3C ห้าม inactive default และห้ามปิดประเภทสุดท้าย, 3D regex `/^[A-Z0-9][A-Z0-9_]{0,29}$/`, 3E batch add แจ้งเตือนแถวกรอกไม่ครบและรหัสซ้ำ, 3F per-row busy lock + เตือนแก้ `is_vessel`
- **Tab 4 (`สุขภาพฐานข้อมูล & Cron`):** 4A/4B error/retry + แสดง `checked_at` + spinner/toast ปุ่มตรวจสอบ
- **Tab 5 (`Audit Logs`):** 5A error/retry + spinner/toast ปุ่มรีเฟรช, 5B Modal ดู JSON Payload เต็ม + ตัวนับแถว + ปุ่มล้างตัวกรอง
