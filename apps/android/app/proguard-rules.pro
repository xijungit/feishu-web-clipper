# 保留 kotlinx.serialization 反射/序列化器与模型类
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.SerializationKt
-keepclassmembers class kotlinx.serialization.json.** { *** Companion; }
-keepclasseswithmembers class kotlinx.serialization.json.** { kotlinx.serialization.KSerializer serializer(...); }
-keep,includedescriptorclasses class com.feishuclipper.app.**$$serializer { *; }
-keepclassmembers class com.feishuclipper.app.** { *** Companion; }
-keepclasseswithmembers class com.feishuclipper.app.** { kotlinx.serialization.KSerializer serializer(...); }
