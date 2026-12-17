package com.cooldesk.technician.data.local

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import kotlinx.coroutines.flow.Flow

/** Things the technician did that still have to reach the server, kept in the order they happened. */
@Entity(tableName = "outbox")
data class OutboxEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val kind: String,
    val jobId: String,
    /** The id the server uses to ignore a repeat of this same tap. */
    val clientId: String,
    val payload: String,
    val filePath: String? = null,
    val createdAt: Long,
    /** "pending" until the server takes it; "rejected" when the server said no (shown to the technician once). */
    val state: String = STATE_PENDING,
    val error: String? = null,
) {
    companion object {
        const val STATE_PENDING = "pending"
        const val STATE_REJECTED = "rejected"
        const val KIND_STEP = "step"
        const val KIND_UNDO = "undo"
        const val KIND_PHOTO = "photo"
        const val KIND_SHIFT_START = "shift_start"
        const val KIND_SHIFT_END = "shift_end"
    }
}

@Entity(tableName = "location_points")
data class LocationEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val latitude: Double,
    val longitude: Double,
    val accuracy: Double?,
    val recordedAt: Long,
)

/** The last answer the server gave for each screen, so the app works with no signal. */
@Entity(tableName = "cache")
data class CacheEntity(
    @PrimaryKey val key: String,
    val json: String,
    val updatedAt: Long,
)

@Dao
interface OutboxDao {
    @Insert
    suspend fun insert(item: OutboxEntity): Long

    @Query("SELECT * FROM outbox WHERE state = 'pending' ORDER BY id LIMIT 1")
    suspend fun next(): OutboxEntity?

    @Query("SELECT * FROM outbox WHERE state = 'pending' AND jobId = :jobId ORDER BY id DESC")
    suspend fun pendingForJob(jobId: String): List<OutboxEntity>

    @Query("SELECT * FROM outbox WHERE id = :id")
    suspend fun get(id: Long): OutboxEntity?

    @Query("SELECT COUNT(*) FROM outbox WHERE state = 'pending'")
    fun observePendingCount(): Flow<Int>

    @Query("SELECT COUNT(*) FROM outbox WHERE state = 'pending' AND kind = 'photo' AND jobId = :jobId")
    fun observePendingPhotos(jobId: String): Flow<Int>

    @Query("SELECT COUNT(*) FROM outbox WHERE state = 'pending'")
    suspend fun pendingCount(): Int

    @Query("SELECT * FROM outbox WHERE state = 'rejected' ORDER BY id")
    fun observeRejected(): Flow<List<OutboxEntity>>

    @Query("UPDATE outbox SET state = 'rejected', error = :error WHERE id = :id")
    suspend fun markRejected(id: Long, error: String)

    @Query("DELETE FROM outbox WHERE id = :id")
    suspend fun delete(id: Long)

    @Query("DELETE FROM outbox WHERE state = 'rejected'")
    suspend fun clearRejected()

    @Query("SELECT filePath FROM outbox WHERE filePath IS NOT NULL")
    suspend fun allFilePaths(): List<String>

    @Query("DELETE FROM outbox")
    suspend fun clear()
}

@Dao
interface LocationDao {
    @Insert
    suspend fun insert(point: LocationEntity)

    @Query("SELECT * FROM location_points ORDER BY recordedAt LIMIT :limit")
    suspend fun oldest(limit: Int): List<LocationEntity>

    @Query("DELETE FROM location_points WHERE id IN (:ids)")
    suspend fun delete(ids: List<Long>)

    @Query("SELECT COUNT(*) FROM location_points")
    fun observeCount(): Flow<Int>

    @Query("DELETE FROM location_points")
    suspend fun clear()
}

@Dao
interface CacheDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun put(entry: CacheEntity)

    @Query("SELECT * FROM cache WHERE `key` = :key")
    suspend fun get(key: String): CacheEntity?

    @Query("SELECT * FROM cache WHERE `key` = :key")
    fun observe(key: String): Flow<CacheEntity?>

    @Query("DELETE FROM cache WHERE `key` = :key")
    suspend fun delete(key: String)

    @Query("SELECT `key` FROM cache WHERE `key` LIKE 'job:%'")
    suspend fun jobKeys(): List<String>

    @Query("DELETE FROM cache")
    suspend fun clear()
}

@Database(entities = [OutboxEntity::class, LocationEntity::class, CacheEntity::class], version = 1, exportSchema = false)
abstract class AppDb : RoomDatabase() {
    abstract fun outbox(): OutboxDao
    abstract fun locations(): LocationDao
    abstract fun cache(): CacheDao

    companion object {
        fun create(context: Context): AppDb =
            Room.databaseBuilder(context, AppDb::class.java, "cooldesk.db")
                .fallbackToDestructiveMigration(dropAllTables = true)
                .build()
    }
}
