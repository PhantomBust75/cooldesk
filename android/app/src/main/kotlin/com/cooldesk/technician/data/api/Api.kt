package com.cooldesk.technician.data.api

import com.cooldesk.technician.BuildConfig
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.Json
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.RequestBody
import retrofit2.HttpException
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Multipart
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Part
import retrofit2.http.Path
import retrofit2.http.Query

const val HISTORY_PAGE_SIZE = 20

interface Api {
    @POST("auth/technician/login")
    suspend fun login(@Body body: LoginRequest): LoginResponse

    @POST("auth/technician/logout")
    suspend fun logout(): OkResponse

    @GET("technician/config")
    suspend fun config(): ConfigDto

    @GET("technician/shift")
    suspend fun shift(): ShiftDto

    @POST("technician/shift/start")
    suspend fun startShift(): ShiftDto

    @POST("technician/shift/end")
    suspend fun endShift(): ShiftDto

    @POST("technician/locations")
    suspend fun locations(@Body body: LocationsRequest): LocationsResponse

    @POST("technician/locations/live")
    suspend fun liveLocation(@Body body: LocationPointDto): LiveLocationResponse

    @GET("technician/my-jobs")
    suspend fun myJobs(): MyJobsDto

    @GET("technician/my-jobs/history")
    suspend fun history(
        @Query("status") status: String? = null,
        @Query("q") query: String? = null,
        @Query("limit") limit: Int = HISTORY_PAGE_SIZE,
        @Query("offset") offset: Int = 0,
    ): List<HistoryItem>

    @GET("technician/my-jobs/{id}")
    suspend fun job(@Path("id") id: String): JobDetail

    @POST("technician/my-jobs/{id}/steps")
    suspend fun step(@Path("id") id: String, @Body body: StepRequest): StepResponse

    @POST("technician/my-jobs/{id}/steps/undo")
    suspend fun undo(@Path("id") id: String, @Body body: UndoRequest): StepResponse

    @Multipart
    @POST("technician/my-jobs/{id}/photos")
    suspend fun photo(
        @Path("id") id: String,
        @Part photo: MultipartBody.Part,
        @Part("clientPhotoId") clientPhotoId: RequestBody,
        @Part("takenAt") takenAt: RequestBody,
    ): PhotoResponse

    @PUT("technician/device")
    suspend fun device(@Body body: DeviceRequest): OkResponse

    @GET("app/version")
    suspend fun version(@Query("versionCode") versionCode: Int): VersionDto

    @GET("payment-methods")
    suspend fun paymentMethods(): List<PaymentMethodDto>

    @GET("office/brands")
    suspend fun brands(): List<BrandDto>

    @GET("service-items")
    suspend fun serviceItems(): List<ServiceItemDto>
}

val AppJson = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    encodeDefaults = false
    isLenient = true
}

fun buildApi(tokenProvider: () -> String?, onUnauthorized: () -> Unit): Api {
    val auth = Interceptor { chain ->
        val builder = chain.request().newBuilder()
        val token = tokenProvider()
        token?.let { builder.header("Authorization", "Bearer $it") }
        val response = chain.proceed(builder.build())
        // 401 on a signed-in request means the session is over. Login itself answers 401 for a wrong password.
        // A 401 for a token that was replaced meanwhile (signed in again on this phone) is about the old session.
        if (response.code == 401 && token == tokenProvider() &&
            !chain.request().url.encodedPath.endsWith("auth/technician/login")
        ) {
            onUnauthorized()
        }
        response
    }
    val client = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(40, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .addInterceptor(auth)
        .build()
    return Retrofit.Builder()
        .baseUrl(BuildConfig.API_BASE_URL)
        .client(client)
        .addConverterFactory(AppJson.asConverterFactory("application/json; charset=UTF-8".toMediaType()))
        .build()
        .create(Api::class.java)
}

/** What went wrong with a request, in the terms the app cares about. */
sealed interface CallFailure {
    /** No signal, timeout, or the server is busy or down: keep the data and try again later. */
    data class Retry(val reason: String) : CallFailure

    /** The server answered and said no. Retrying the same request cannot help. */
    data class Rejected(val code: Int, val message: String) : CallFailure

    /** The session ended (signed out, replaced by another phone, or the account was switched off). */
    data object SignedOut : CallFailure
}

sealed interface CallResult<out T> {
    data class Success<T>(val value: T) : CallResult<T>
    data class Failure(val failure: CallFailure) : CallResult<Nothing>
}

suspend fun <T> safeCall(block: suspend () -> T): CallResult<T> =
    try {
        CallResult.Success(block())
    } catch (e: HttpException) {
        CallResult.Failure(classify(e))
    } catch (e: IOException) {
        CallResult.Failure(CallFailure.Retry(e.message ?: "No connection"))
    }

private fun classify(e: HttpException): CallFailure {
    val code = e.code()
    return when {
        code == 401 -> CallFailure.SignedOut
        code == 408 || code == 429 || code >= 500 -> CallFailure.Retry("Server busy ($code)")
        else -> CallFailure.Rejected(code, serverMessage(e))
    }
}

private fun serverMessage(e: HttpException): String {
    val body = runCatching { e.response()?.errorBody()?.string() }.getOrNull().orEmpty()
    val message = runCatching {
        val element = AppJson.parseToJsonElement(body)
        val field = (element as? kotlinx.serialization.json.JsonObject)?.get("message")
        when (field) {
            is kotlinx.serialization.json.JsonArray -> field.joinToString(". ") { (it as? kotlinx.serialization.json.JsonPrimitive)?.content.orEmpty() }
            is kotlinx.serialization.json.JsonPrimitive -> field.content
            else -> ""
        }
    }.getOrDefault("")
    return message.ifBlank { "Request was not accepted (${e.code()})" }
}
