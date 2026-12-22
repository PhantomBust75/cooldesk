package com.cooldesk.technician.util

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.media.ExifInterface
import android.net.Uri
import java.io.File
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.UUID
import kotlin.math.max
import kotlin.math.roundToInt

object Photos {
    private const val MAX_SIDE = 1600
    private const val QUALITY = 75

    /** A fresh file in the app cache for the camera to write into. */
    fun newCameraFile(context: Context): File {
        val dir = File(context.cacheDir, "camera").apply { mkdirs() }
        return File(dir, "${UUID.randomUUID()}.jpg")
    }

    /**
     * Shrinks a camera photo so it uploads quickly on a weak connection (about 200-400 KB), keeps it the
     * right way up, and stores it where it survives until it has been sent. The camera original is deleted.
     */
    fun compressForUpload(context: Context, source: File): File? {
        if (!source.exists() || source.length() == 0L) return null
        return shrink(context, ImageDecoder.createSource(source))?.also { source.delete() }
    }

    /** The same for a photo picked from the gallery, which stays where it is. */
    fun compressFromGallery(context: Context, uri: Uri): File? =
        shrink(context, ImageDecoder.createSource(context.contentResolver, uri))

    /** When a gallery photo was taken, from its EXIF data; null when the photo does not say. */
    fun takenAt(context: Context, uri: Uri): Instant? = try {
        context.contentResolver.openInputStream(uri)?.use { stream ->
            val exif = ExifInterface(stream)
            exif.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL)?.let { stamp ->
                val local = LocalDateTime.parse(stamp, EXIF_TIME)
                val offset = exif.getAttribute(ExifInterface.TAG_OFFSET_TIME_ORIGINAL)
                if (offset != null) local.atOffset(ZoneOffset.of(offset)).toInstant()
                else local.atZone(ZoneId.systemDefault()).toInstant()
            }
        }
    } catch (e: Exception) {
        null
    }

    private val EXIF_TIME = DateTimeFormatter.ofPattern("yyyy:MM:dd HH:mm:ss")

    private fun shrink(context: Context, source: ImageDecoder.Source): File? {
        val target = File(File(context.filesDir, "photos").apply { mkdirs() }, "${UUID.randomUUID()}.jpg")
        return try {
            val bitmap = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
                val longest = max(info.size.width, info.size.height)
                if (longest > MAX_SIDE) {
                    val scale = MAX_SIDE.toFloat() / longest
                    decoder.setTargetSize(
                        (info.size.width * scale).roundToInt().coerceAtLeast(1),
                        (info.size.height * scale).roundToInt().coerceAtLeast(1),
                    )
                }
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            }
            target.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, QUALITY, it) }
            bitmap.recycle()
            target
        } catch (e: Exception) {
            target.delete()
            null
        }
    }
}
