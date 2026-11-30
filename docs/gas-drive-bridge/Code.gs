/**
 * Vehicle App — Companion Google Apps Script Drive Bridge v2.1.0
 *
 * Features:
 *   - 2-Level Subfolder Hierarchy (`subFolderPath: [layer1, layer2]`):
 *       Root Folder -> Layer 1 (ทะเบียนรถ / หมายเลขใบอนุญาต) -> Layer 2 (วันเดือนปี พ.ศ. DD-MM-BBBB) -> File
 *   - Skips trashed folders (`!f.isTrashed()`) when resolving subfolder paths.
 *   - Compatible with BOTH Portal SSO v2.8.0 (`GET ?action=verify`, `POST action='upload'` with `base64`/`filename`)
 *     AND Vehicle App legacy protocol (`POST action='testFolder'`, `POST action='uploadFile'` with `base64Data`/`fileName`).
 *   - Safe Multi-Tier Sharing (ANYONE_WITH_LINK -> DOMAIN_WITH_LINK -> inherited).
 *
 * Deploy as Web App (Deploy -> Manage deployments -> Edit -> New version):
 *   - Execute as: Me (Google Account with access to the target Drive folders)
 *   - Who has access: Anyone (required so Google sends CORS headers to vehicle-stb.pages.dev)
 */

var BRIDGE_VERSION = '2.1.0';
var ALLOWED_MIMES = ['application/pdf', 'image/jpeg', 'image/png'];
var MAX_BYTES = 15 * 1024 * 1024;

function sanitizeFolderSegment_(raw) {
  var cleaned = String(raw || '')
    .replace(/\//g, '-')
    .replace(/[\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length > 100) {
    cleaned = cleaned.substring(0, 100).trim();
  }
  return cleaned;
}

function getOrCreateChildFolder_(parentFolder, rawName) {
  var cleanName = sanitizeFolderSegment_(rawName);
  if (!cleanName) return null;
  var iter = parentFolder.getFoldersByName(cleanName);
  while (iter.hasNext()) {
    var existing = iter.next();
    if (!existing.isTrashed()) {
      return existing;
    }
  }
  return parentFolder.createFolder(cleanName);
}

function getOrCreateFolderPath_(rootFolder, segments) {
  var current = rootFolder;
  var level1FolderId = '';
  var resolvedSegments = [];
  if (!segments || !segments.length) {
    return { folder: rootFolder, level1FolderId: '', pathSegments: [] };
  }
  var maxDepth = Math.min(segments.length, 3);
  for (var i = 0; i < maxDepth; i++) {
    var clean = sanitizeFolderSegment_(segments[i]);
    if (!clean) continue;
    var nextFolder = getOrCreateChildFolder_(current, clean);
    if (nextFolder) {
      current = nextFolder;
      resolvedSegments.push(clean);
      if (resolvedSegments.length === 1) {
        level1FolderId = current.getId();
      }
    }
  }
  return {
    folder: current,
    level1FolderId: level1FolderId,
    pathSegments: resolvedSegments,
  };
}

function doGet(e) {
  try {
    var params = (e && e.parameter) || {};
    var action = String(params.action || '').toLowerCase();
    var mode = String(params.mode || '').toLowerCase();

    if (action === 'verify' || action === 'ping') {
      if (mode === 'ping' || (!params.folderId && action === 'ping')) {
        return jsonOut_({
          ok: true,
          success: true,
          service: 'vehicle-app-drive-bridge',
          version: BRIDGE_VERSION,
          message: 'เชื่อมต่อ Google Apps Script Web App สำเร็จ (v' + BRIDGE_VERSION + ')',
        });
      }
      if (params.folderId) {
        return jsonOut_(handleTestFolder_({ folderId: params.folderId }));
      }
      return jsonOut_({
        ok: true,
        success: true,
        service: 'vehicle-app-drive-bridge',
        version: BRIDGE_VERSION,
        message: 'เชื่อมต่อ Google Apps Script Web App สำเร็จ (v' + BRIDGE_VERSION + ')',
      });
    }

    return jsonOut_({
      ok: true,
      success: true,
      service: 'vehicle-app-drive-bridge',
      version: BRIDGE_VERSION,
      message: 'Vehicle App Drive Bridge v' + BRIDGE_VERSION + ' is running',
    });
  } catch (err) {
    return jsonOut_({
      ok: false,
      success: false,
      version: BRIDGE_VERSION,
      error: err && err.message ? err.message : String(err),
      message: err && err.message ? err.message : String(err),
    });
  }
}

function doPost(e) {
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var req = JSON.parse(raw);
    var action = String(req.action || '');

    if (action === 'ping' || action === 'verify') {
      if (req.folderId) return jsonOut_(handleTestFolder_(req));
      return jsonOut_({
        ok: true,
        success: true,
        version: BRIDGE_VERSION,
        message: 'เชื่อมต่อ Google Apps Script Web App สำเร็จ (v' + BRIDGE_VERSION + ')',
      });
    }
    if (action === 'testFolder') {
      return jsonOut_(handleTestFolder_(req));
    }
    if (action === 'uploadFile' || action === 'upload') {
      return jsonOut_(handleUploadFile_(req));
    }
    return jsonOut_({
      ok: false,
      success: false,
      version: BRIDGE_VERSION,
      error: 'Unsupported action: ' + action,
      message: 'Unsupported action: ' + action,
    });
  } catch (err) {
    return jsonOut_({
      ok: false,
      success: false,
      version: BRIDGE_VERSION,
      error: err && err.message ? err.message : String(err),
      message: err && err.message ? err.message : String(err),
    });
  }
}

function handleTestFolder_(req) {
  var folderId = String(req.folderId || '').trim();
  if (!folderId) throw new Error('Missing folderId');
  var folder = DriveApp.getFolderById(folderId);
  if (folder.isTrashed()) {
    throw new Error('โฟลเดอร์ปลายทางอยู่ในถังขยะ (Trashed)');
  }
  return {
    ok: true,
    success: true,
    version: BRIDGE_VERSION,
    folderId: folder.getId(),
    folderName: folder.getName(),
    message: 'เชื่อมต่อโฟลเดอร์ "' + folder.getName() + '" สำเร็จ (v' + BRIDGE_VERSION + ')',
  };
}

function trySetFileReadable_(file) {
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return;
  } catch (e1) {
    try {
      file.setSharing(DriveApp.Access.DOMAIN_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (e2) {
      // Keep inherited folder permissions if domain policy blocks sharing changes
    }
  }
}

function handleUploadFile_(req) {
  var rootFolderId = String(req.rootFolderId || req.folderId || '').trim();
  var mimeType = String(req.mimeType || '').toLowerCase();
  var base64Data = String(req.base64Data || req.base64 || '');
  if (!base64Data && req.base64DataUrl) {
    var dataUrl = String(req.base64DataUrl);
    base64Data = dataUrl.indexOf(',') !== -1 ? dataUrl.split(',').pop() : dataUrl;
  }

  var fileName = String(req.fileName || req.filename || 'attachment').replace(/[\\/:*?"<>|]/g, '_');
  var vehicleCode = String(req.vehicleCode || 'VEHICLE').replace(/[\\/:*?"<>|]/g, '_');
  var vehicleLabel = String(req.vehicleLabel || '').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);

  if (ALLOWED_MIMES.indexOf(mimeType) === -1) {
    throw new Error('รองรับเฉพาะไฟล์ PDF, JPG, PNG เท่านั้น');
  }
  if (!base64Data) {
    throw new Error('ไม่พบข้อมูลไฟล์ Base64');
  }
  if (!rootFolderId) {
    throw new Error('Missing rootFolderId');
  }

  var bytes = Utilities.base64Decode(base64Data);
  if (bytes.length > MAX_BYTES) {
    throw new Error('ขนาดไฟล์เกินกำหนดสูงสุดของ Drive Bridge (15 MB)');
  }

  var root = DriveApp.getFolderById(rootFolderId);
  var segments = [];
  if (Array.isArray(req.subFolderPath) && req.subFolderPath.length > 0) {
    segments = req.subFolderPath;
  } else if (req.subFolderName) {
    segments = [String(req.subFolderName)];
  } else {
    segments = [vehicleLabel ? vehicleCode + ' - ' + vehicleLabel : vehicleCode];
  }

  var resolved = getOrCreateFolderPath_(root, segments);
  var targetFolder = resolved.folder;

  var stamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd-HHmmss');
  var finalName = stamp + '-' + fileName;
  var blob = Utilities.newBlob(bytes, mimeType, finalName);
  var created = targetFolder.createFile(blob);
  trySetFileReadable_(created);

  return {
    ok: true,
    success: true,
    version: BRIDGE_VERSION,
    url: created.getUrl(),
    fileId: created.getId(),
    folderId: targetFolder.getId(),
    level1FolderId: resolved.level1FolderId || targetFolder.getId(),
    subFolderPath: resolved.pathSegments,
    fileName: finalName,
  };
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
