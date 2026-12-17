package com.cooldesk.technician.util

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import java.io.File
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
        val target = File(File(context.filesDir, "photos").apply { mkdirs() }, "${UUID.randomUUID()}.jpg")
        return try {
            val bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(source)) { decoder, info, _ ->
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
            source.delete()
            target
        } catch (e: Exception) {
            target.delete()
            null
        }
    }
}
