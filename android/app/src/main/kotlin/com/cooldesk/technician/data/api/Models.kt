package com.cooldesk.technician.data.api

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive

/**
 * The server sends some numbers as numbers and some (database decimals) as text. This reads both as text
 * so a model never fails to load because of that.
 */
object LenientText : KSerializer<String?> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("LenientText", PrimitiveKind.STRING)

    override fun deserialize(decoder: Decoder): String? {
        val element = (decoder as JsonDecoder).decodeJsonElement()
        return if (element is JsonPrimitive && element !is JsonNull) element.content else null
    }

    override fun serialize(encoder: Encoder, value: String?) {
        if (value == null) encoder.encodeNull() else encoder.encodeString(value)
    }
}

// ---- auth

@Serializable
data class LoginRequest(
    val email: String,
    val password: String,
    val deviceId: String,
    val deviceLabel: String? = null,
    val appVersion: String? = null,
)

@Serializable
data class UserDto(
    val id: String,
    val name: String? = null,
    val email: String? = null,
)

@Serializable
data class LoginResponse(val accessToken: String, val user: UserDto)

@Serializable
data class OkResponse(val ok: Boolean = true)

// ---- config

@Serializable
data class ReasonDto(val id: String, val label: String, val code: String? = null)

@Serializable
data class ConfigDto(
    val arrivalDistanceMeters: Int = 300,
    val undoWindowSeconds: Int = 120,
    val locationIntervalSeconds: Int = 120,
    val liveIntervalSeconds: Int = 5,
    val delayReasons: List<ReasonDto> = emptyList(),
    val cannotCompleteReasons: List<ReasonDto> = emptyList(),
)

// ---- shift and location

@Serializable
data class ShiftInfo(val id: String, val startedAt: String)

@Serializable
data class LastShift(val endedAt: String, val endedAutomatically: Boolean = false)

@Serializable
data class WorkToday(
    val isDayOff: Boolean = false,
    val startTime: String? = null,
    val endTime: String? = null,
)

@Serializable
data class ShiftDto(
    val onShift: Boolean = false,
    val shift: ShiftInfo? = null,
    val lastShift: LastShift? = null,
    val today: WorkToday? = null,
)

@Serializable
data class LocationPointDto(
    val latitude: Double,
    val longitude: Double,
    val accuracyMeters: Double? = null,
    val recordedAt: String,
)

@Serializable
data class LocationsRequest(val points: List<LocationPointDto>)

@Serializable
data class LocationsResponse(
    val received: Int = 0,
    val accepted: Int = 0,
    val shiftOpen: Boolean = true,
)

@Serializable
data class LiveLocationResponse(val accepted: Boolean = false, val shiftOpen: Boolean = true)

// ---- jobs

@Serializable
data class JobItem(
    val id: String,
    val type: String,
    val status: String,
    val customerName: String = "",
    val address: String = "",
    val brandName: String? = null,
    val scheduledAt: String? = null,
    val expectedMinutes: Int? = null,
    val hasPin: Boolean = false,
    val workStartedAt: String? = null,
    val isQueued: Boolean = false,
    val nextSteps: List<String> = emptyList(),
)

@Serializable
data class MyJobsDto(
    val current: JobItem? = null,
    val queue: List<JobItem> = emptyList(),
    val upcoming: List<JobItem> = emptyList(),
)

@Serializable
data class HistoryItem(
    val id: String,
    val type: String,
    val status: String,
    val customerName: String = "",
    val address: String = "",
    val brandName: String? = null,
    val completedAt: String? = null,
    val amount: Double? = null,
    val paymentMethodName: String? = null,
)

@Serializable
data class TimelineEvent(
    val eventType: String,
    val actorName: String? = null,
    val fromStatus: String? = null,
    val toStatus: String? = null,
    val reason: String? = null,
    val occurredAt: String? = null,
)

@Serializable
data class PaymentItem(
    val name: String = "",
    val unitPrice: Double = 0.0,
    val quantity: Double = 0.0,
    val total: Double = 0.0,
)

@Serializable
data class PaymentInfo(
    val amount: Double = 0.0,
    val status: String = "",
    val methodName: String? = null,
    val recordedByName: String? = null,
    val recordedAt: String? = null,
    val installedBrandName: String? = null,
    val installationCharge: Double? = null,
    val items: List<PaymentItem> = emptyList(),
)

@Serializable
data class UnitDto(
    val label: String? = null,
    val model: String? = null,
    @kotlinx.serialization.SerialName("unit_type")
    val unitType: String? = null,
    @Serializable(with = LenientText::class)
    val tonnage: String? = null,
)

@Serializable
data class TaskDto(
    val name: String = "",
    val standardMinutes: Int? = null,
)

@Serializable
data class StepRecord(
    val step: String,
    val recordedAt: String,
    val farFromPin: Boolean? = null,
    val distanceFromPinMeters: Int? = null,
)

@Serializable
data class JobDetail(
    val id: String,
    val type: String,
    val status: String,
    val customerName: String = "",
    val phone: String? = null,
    val address: String = "",
    @Serializable(with = LenientText::class)
    val latitude: String? = null,
    @Serializable(with = LenientText::class)
    val longitude: String? = null,
    val brandName: String? = null,
    val dealerName: String? = null,
    val officeNotes: String? = null,
    val scheduledAt: String? = null,
    val expectedMinutes: Int? = null,
    val units: List<UnitDto> = emptyList(),
    val tasks: List<TaskDto> = emptyList(),
    val steps: List<StepRecord> = emptyList(),
    val nextSteps: List<String> = emptyList(),
    val undoableUntil: String? = null,
    val photoCount: Int = 0,
    val timeline: List<TimelineEvent> = emptyList(),
    val payment: PaymentInfo? = null,
)

// ---- steps

@Serializable
data class ServiceItemLine(
    val serviceItemId: String? = null,
    val name: String,
    val unitPrice: Double,
    val quantity: Double,
    /** The server insists on this and does not work it out itself: unitPrice x quantity. */
    val total: Double,
)

@Serializable
data class StepRequest(
    val clientActionId: String,
    val step: String,
    val recordedAt: String,
    val latitude: Double? = null,
    val longitude: Double? = null,
    val accuracyMeters: Double? = null,
    val delayReasonId: String? = null,
    val paymentAmount: Double? = null,
    val paymentMethodId: String? = null,
    val paymentStatus: String? = null,
    val serviceItems: List<ServiceItemLine>? = null,
    val installedBrandId: String? = null,
    val installationCharge: Double? = null,
    val reasonId: String? = null,
    val note: String? = null,
)

@Serializable
data class StepResponse(
    val ok: Boolean = true,
    val duplicate: Boolean = false,
    val status: String? = null,
    val nextSteps: List<String> = emptyList(),
    val farFromPin: Boolean? = null,
)

@Serializable
data class UndoRequest(val clientActionId: String)

@Serializable
data class PhotoResponse(val ok: Boolean = true, val duplicate: Boolean = false)

// ---- device and updates

@Serializable
data class DeviceRequest(
    val deviceId: String,
    val fcmToken: String,
    val deviceLabel: String? = null,
    val appVersion: String? = null,
)

@Serializable
data class LatestRelease(
    val versionCode: Int,
    val versionName: String = "",
    val apkUrl: String = "",
    val notes: String? = null,
)

@Serializable
data class VersionDto(
    val latest: LatestRelease? = null,
    val updateAvailable: Boolean = false,
    val updateRequired: Boolean = false,
)

// ---- existing endpoints the completion screen reuses

@Serializable
data class PaymentMethodDto(
    val id: String,
    val name: String,
    @kotlinx.serialization.SerialName("is_active")
    val isActive: Boolean = true,
)

@Serializable
data class BrandDto(
    val id: String,
    val name: String,
    @kotlinx.serialization.SerialName("installation_charge")
    @Serializable(with = LenientText::class)
    val installationCharge: String? = null,
    @kotlinx.serialization.SerialName("is_active")
    val isActive: Boolean = true,
)

@Serializable
data class ServiceItemDto(
    val id: String,
    val name: String,
    @kotlinx.serialization.SerialName("unit_price")
    @Serializable(with = LenientText::class)
    val unitPrice: String? = null,
    @kotlinx.serialization.SerialName("unit_label")
    val unitLabel: String? = null,
    /** "fixed" is one price per job; "variable" is a price per unit (metres of pipe, litres of gas...). */
    @kotlinx.serialization.SerialName("pricing_type")
    val pricingType: String? = null,
)
