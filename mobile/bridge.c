#include <jni.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

extern char *dragon_mobile_call(int32_t start, const uint8_t *bytes, size_t length);
extern void dragon_mobile_free(char *result);

JNIEXPORT jbyteArray JNICALL
Java_dev_bluedragon_companion_MobileActivity_requestNative(JNIEnv *env, jclass type, jint mode, jbyteArray data) {
    (void)type;
    if (!data) return NULL;
    jsize len = (*env)->GetArrayLength(env, data);
    if (len <= 0 || len > 1500000) return NULL;
    uint8_t *buffer = malloc((size_t)len);
    if (!buffer) return NULL;
    (*env)->GetByteArrayRegion(env, data, 0, len, (jbyte *)buffer);
    if ((*env)->ExceptionCheck(env)) { free(buffer); return NULL; }
    char *json = dragon_mobile_call(mode, buffer, (size_t)len);
    memset(buffer, 0, (size_t)len);
    free(buffer);
    if (!json) return NULL;
    size_t size = strlen(json);
    jbyteArray output = size <= 8000000 ? (*env)->NewByteArray(env,(jsize)size) : NULL;
    if (output) (*env)->SetByteArrayRegion(env, output, 0, (jsize)size, (jbyte *)json);
    dragon_mobile_free(json);
    return output;
}
