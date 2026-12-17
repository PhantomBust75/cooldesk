# Retrofit, OkHttp, kotlinx.serialization, Room, WorkManager and Firebase ship their own consumer rules.
# Keep the API models: they are read and written through generated serializers.
-keep class com.cooldesk.technician.data.api.** { *; }
-keepclassmembers class com.cooldesk.technician.data.api.** { *; }
