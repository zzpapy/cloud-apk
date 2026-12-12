package com.zzpapy.cloud

import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.DocumentsContract.Root
import android.provider.DocumentsProvider
import android.webkit.MimeTypeMap
import org.json.JSONObject
import java.io.DataOutputStream
import java.io.File
import java.io.FileNotFoundException
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.UUID

/**
 * « Mon cloud » dans le sélecteur de fichiers d'Android (Enregistrer sous / Ouvrir).
 * Le fournisseur parle à l'API du site avec le jeton que l'appli dépose dans provider.json
 * quand tu es connecté (et supprime quand tu verrouilles l'appli).
 */
class CloudDocumentsProvider : DocumentsProvider() {

    private class Session(val base: String, val token: String)

    companion object {
        private const val ROOT_ID = "cloud"
        private const val AUTHORITY = "com.zzpapy.cloud.documents"
        private val ROOT_PROJECTION = arrayOf(
            Root.COLUMN_ROOT_ID,
            Root.COLUMN_FLAGS,
            Root.COLUMN_ICON,
            Root.COLUMN_TITLE,
            Root.COLUMN_DOCUMENT_ID,
        )
        private val DOC_PROJECTION = arrayOf(
            Document.COLUMN_DOCUMENT_ID,
            Document.COLUMN_MIME_TYPE,
            Document.COLUMN_DISPLAY_NAME,
            Document.COLUMN_LAST_MODIFIED,
            Document.COLUMN_FLAGS,
            Document.COLUMN_SIZE,
        )
    }

    override fun onCreate(): Boolean = true

    // ---------- identifiants de documents ----------
    // dossier : d:<chemin>   fichier : f:<id>:<dossier>:<nom>   nouveau fichier en cours d'écriture : n:<uuid>:<dossier>:<nom>

    private fun dirId(path: String) = "d:" + Uri.encode(path)

    private fun fileId(id: Long, folder: String, name: String) = "f:" + id + ":" + Uri.encode(folder) + ":" + Uri.encode(name)

    private fun newId(uuid: String, folder: String, name: String) = "n:" + uuid + ":" + Uri.encode(folder) + ":" + Uri.encode(name)

    private fun dirPath(documentId: String?): String {
        if (documentId == null || !documentId.startsWith("d:")) {
            throw FileNotFoundException("Dossier invalide")
        }
        return Uri.decode(documentId.substring(2))
    }

    private fun parts(documentId: String?): List<String> {
        val p = (documentId ?: "").split(":", limit = 4)
        if (p.size < 4) {
            throw FileNotFoundException("Document invalide")
        }
        return listOf(p[0], p[1], Uri.decode(p[2]), Uri.decode(p[3]))
    }

    // ---------- session et réseau ----------

    private fun session(): Session? {
        val ctx = context ?: return null
        return try {
            val file = File(ctx.filesDir, "provider.json")
            if (!file.exists()) {
                null
            } else {
                val json = JSONObject(file.readText(Charsets.UTF_8))
                val token = json.optString("token", "")
                val base = json.optString("base", "")
                if (token.isEmpty() || base.isEmpty()) null else Session(base.trimEnd('/'), token)
            }
        } catch (e: Exception) {
            null
        }
    }

    private fun needSession(): Session =
        session() ?: throw FileNotFoundException("Ouvre l'appli Mon cloud et connecte-toi d'abord.")

    private fun connect(method: String, path: String, s: Session): HttpURLConnection {
        val c = URL(s.base + path).openConnection() as HttpURLConnection
        c.requestMethod = method
        c.setRequestProperty("Authorization", "Bearer " + s.token)
        c.setRequestProperty("Accept", "application/json")
        c.connectTimeout = 15000
        c.readTimeout = 120000
        return c
    }

    private fun readJson(c: HttpURLConnection): JSONObject {
        val code = c.responseCode
        val stream = if (code in 200..299) c.inputStream else c.errorStream
        val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
        val json = try {
            JSONObject(text)
        } catch (e: Exception) {
            JSONObject()
        }
        if (code !in 200..299 || !json.optBoolean("ok", true)) {
            throw FileNotFoundException(json.optString("error", "Erreur $code"))
        }
        return json
    }

    private fun getJson(path: String, s: Session): JSONObject = readJson(connect("GET", path, s))

    private fun postJson(path: String, body: JSONObject?, s: Session): JSONObject {
        val c = connect("POST", path, s)
        if (body != null) {
            val bytes = body.toString().toByteArray(Charsets.UTF_8)
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.setFixedLengthStreamingMode(bytes.size)
            c.outputStream.use { it.write(bytes) }
        }
        return readJson(c)
    }

    private fun pendingFile(uuid: String): File {
        val dir = File(context!!.cacheDir, "pending")
        dir.mkdirs()
        return File(dir, uuid)
    }

    private fun mimeOf(name: String): String {
        val ext = name.substringAfterLast('.', "").lowercase(Locale.ROOT)
        return MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
    }

    private fun parseDate(iso: String): Long? = try {
        SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US).parse(iso)?.time
    } catch (e: Exception) {
        null
    }

    private fun notifyFolder(path: String) {
        context?.contentResolver?.notifyChange(DocumentsContract.buildChildDocumentsUri(AUTHORITY, dirId(path)), null)
    }

    private fun errorCursor(projection: Array<out String>?, message: String): Cursor {
        val result = MatrixCursor(projection ?: DOC_PROJECTION)
        result.extras = Bundle().apply { putString(DocumentsContract.EXTRA_ERROR, message) }
        return result
    }

    // ---------- lignes de résultat ----------

    private fun addDir(result: MatrixCursor, path: String, name: String) {
        result.newRow()
            .add(Document.COLUMN_DOCUMENT_ID, dirId(path))
            .add(Document.COLUMN_MIME_TYPE, Document.MIME_TYPE_DIR)
            .add(Document.COLUMN_DISPLAY_NAME, name)
            .add(Document.COLUMN_LAST_MODIFIED, null)
            .add(Document.COLUMN_FLAGS, Document.FLAG_DIR_SUPPORTS_CREATE)
            .add(Document.COLUMN_SIZE, null)
    }

    private fun addFile(result: MatrixCursor, id: Long, folder: String, name: String, mime: String, size: Long?, date: Long?) {
        result.newRow()
            .add(Document.COLUMN_DOCUMENT_ID, fileId(id, folder, name))
            .add(Document.COLUMN_MIME_TYPE, if (mime.isEmpty()) mimeOf(name) else mime)
            .add(Document.COLUMN_DISPLAY_NAME, name)
            .add(Document.COLUMN_LAST_MODIFIED, date)
            .add(Document.COLUMN_FLAGS, Document.FLAG_SUPPORTS_DELETE)
            .add(Document.COLUMN_SIZE, size)
    }

    // ---------- DocumentsProvider ----------

    override fun queryRoots(projection: Array<out String>?): Cursor {
        val result = MatrixCursor(projection ?: ROOT_PROJECTION)
        result.newRow()
            .add(Root.COLUMN_ROOT_ID, ROOT_ID)
            .add(Root.COLUMN_FLAGS, Root.FLAG_SUPPORTS_CREATE)
            .add(Root.COLUMN_ICON, context?.applicationInfo?.icon ?: 0)
            .add(Root.COLUMN_TITLE, "Mon cloud")
            .add(Root.COLUMN_DOCUMENT_ID, dirId(""))
        return result
    }

    override fun queryDocument(documentId: String?, projection: Array<out String>?): Cursor {
        val result = MatrixCursor(projection ?: DOC_PROJECTION)
        val id = documentId ?: throw FileNotFoundException("Document invalide")

        if (id.startsWith("d:")) {
            val path = dirPath(id)
            addDir(result, path, if (path.isEmpty()) "Mon cloud" else path.substringAfterLast('/'))
            return result
        }

        val p = parts(id)
        if (p[0] == "n") {
            val tmp = pendingFile(p[1])
            result.newRow()
                .add(Document.COLUMN_DOCUMENT_ID, id)
                .add(Document.COLUMN_MIME_TYPE, mimeOf(p[3]))
                .add(Document.COLUMN_DISPLAY_NAME, p[3])
                .add(Document.COLUMN_LAST_MODIFIED, System.currentTimeMillis())
                .add(Document.COLUMN_FLAGS, Document.FLAG_SUPPORTS_WRITE or Document.FLAG_SUPPORTS_DELETE)
                .add(Document.COLUMN_SIZE, if (tmp.exists()) tmp.length() else 0L)
            return result
        }

        // fichier existant : on retrouve sa taille et son type dans la liste de son dossier
        var mime = ""
        var size: Long? = null
        var date: Long? = null
        try {
            val json = getJson("/api/list?d=" + Uri.encode(p[2]), needSession())
            val files = json.optJSONArray("files")
            if (files != null) {
                for (i in 0 until files.length()) {
                    val f = files.getJSONObject(i)
                    if (f.optLong("id") == p[1].toLong()) {
                        mime = f.optString("mime", "")
                        size = f.optLong("size")
                        date = parseDate(f.optString("date", ""))
                    }
                }
            }
        } catch (e: Exception) {
            // on renvoie quand même une ligne avec le nom
        }
        addFile(result, p[1].toLong(), p[2], p[3], mime, size, date)
        return result
    }

    override fun queryChildDocuments(parentDocumentId: String?, projection: Array<out String>?, sortOrder: String?): Cursor {
        val result = MatrixCursor(projection ?: DOC_PROJECTION)
        val s = session() ?: return errorCursor(projection, "Ouvre l'appli Mon cloud et connecte-toi d'abord.")
        try {
            val path = dirPath(parentDocumentId)
            val json = getJson("/api/list?d=" + Uri.encode(path), s)
            val folders = json.optJSONArray("folders")
            if (folders != null) {
                for (i in 0 until folders.length()) {
                    val f = folders.getJSONObject(i)
                    addDir(result, f.getString("path"), f.getString("name"))
                }
            }
            val files = json.optJSONArray("files")
            if (files != null) {
                for (i in 0 until files.length()) {
                    val f = files.getJSONObject(i)
                    addFile(
                        result,
                        f.getLong("id"),
                        f.optString("folder", ""),
                        f.getString("name"),
                        f.optString("mime", ""),
                        f.optLong("size"),
                        parseDate(f.optString("date", "")),
                    )
                }
            }
            result.setNotificationUri(context?.contentResolver, DocumentsContract.buildChildDocumentsUri(AUTHORITY, parentDocumentId))
        } catch (e: Exception) {
            return errorCursor(projection, e.message ?: "Erreur")
        }
        return result
    }

    override fun openDocument(documentId: String?, mode: String?, signal: CancellationSignal?): ParcelFileDescriptor {
        val p = parts(documentId)
        val m = mode ?: "r"

        if (p[0] == "n") {
            val tmp = pendingFile(p[1])
            val folder = p[2]
            val name = p[3]
            val fdMode = ParcelFileDescriptor.parseMode(m)
            return ParcelFileDescriptor.open(tmp, fdMode, Handler(Looper.getMainLooper())) { error ->
                if (error == null && m.contains('w')) {
                    // l'envoi réseau ne peut pas se faire sur le fil principal
                    Thread {
                        try {
                            upload(tmp, folder, name)
                        } catch (e: Exception) {
                            // le fichier n'a pas pu être envoyé
                        } finally {
                            notifyFolder(folder)
                        }
                    }.start()
                }
            }
        }

        if (m != "r") {
            throw FileNotFoundException("Modifier un fichier existant n'est pas pris en charge.")
        }

        val s = needSession()
        val dir = File(context!!.cacheDir, "provider")
        dir.mkdirs()
        val target = File(dir, p[1] + "-" + p[3].replace(Regex("[\\\\/:*?\"<>|]"), "_"))
        val c = connect("GET", "/api/files/" + p[1] + "/download", s)
        if (c.responseCode !in 200..299) {
            throw FileNotFoundException("Téléchargement impossible (" + c.responseCode + ")")
        }
        c.inputStream.use { input ->
            target.outputStream().use { output -> input.copyTo(output) }
        }
        return ParcelFileDescriptor.open(target, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    override fun createDocument(parentDocumentId: String?, mimeType: String?, displayName: String?): String? {
        val folder = dirPath(parentDocumentId)
        val name = (displayName ?: "fichier").trim()

        if (mimeType == Document.MIME_TYPE_DIR) {
            val body = JSONObject().put("name", name).put("parent", folder)
            val json = postJson("/api/folders", body, needSession())
            notifyFolder(folder)
            return dirId(json.getString("path"))
        }

        val uuid = UUID.randomUUID().toString()
        val tmp = pendingFile(uuid)
        tmp.writeBytes(ByteArray(0))
        return newId(uuid, folder, name)
    }

    override fun deleteDocument(documentId: String?) {
        val p = parts(documentId)
        when (p[0]) {
            "f" -> {
                postJson("/api/files/" + p[1] + "/delete", null, needSession())
                notifyFolder(p[2])
            }
            "n" -> pendingFile(p[1]).delete()
            else -> throw UnsupportedOperationException("Les dossiers se suppriment depuis le site.")
        }
    }

    // ---------- envoi d'un nouveau fichier vers le serveur ----------

    private fun upload(tmp: File, folder: String, name: String) {
        val s = needSession()
        val boundary = "----moncloud" + UUID.randomUUID().toString().replace("-", "")
        val nl = "\r\n"

        fun field(fieldName: String, value: String): ByteArray =
            ("--" + boundary + nl + "Content-Disposition: form-data; name=\"" + fieldName + "\"" + nl + nl + value + nl)
                .toByteArray(Charsets.UTF_8)

        val safeName = name.replace("\"", "_").replace("\r", "").replace("\n", "")
        val head = field("d", folder) + field("name", name) +
            ("--" + boundary + nl + "Content-Disposition: form-data; name=\"file\"; filename=\"" + safeName + "\"" + nl +
                "Content-Type: " + mimeOf(name) + nl + nl).toByteArray(Charsets.UTF_8)
        val tail = (nl + "--" + boundary + "--" + nl).toByteArray(Charsets.UTF_8)

        val c = connect("POST", "/api/upload", s)
        c.doOutput = true
        c.setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
        c.setFixedLengthStreamingMode(head.size.toLong() + tmp.length() + tail.size.toLong())
        DataOutputStream(c.outputStream).use { out ->
            out.write(head)
            tmp.inputStream().use { it.copyTo(out) }
            out.write(tail)
            out.flush()
        }
        readJson(c)
        tmp.delete()
    }
}
