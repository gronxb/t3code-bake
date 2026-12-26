// HighlightsLibrary.tokenize of Highlights.kt.
#include <jni.h>
#include <stdlib.h>

#include "t3_highlights.h"

JNIEXPORT jintArray JNICALL Java_bakenative_app_highlights_HighlightsLibrary_tokenize(
    JNIEnv* env, jobject self, jbyteArray source, jint language) {
  (void)self;
  jsize length = (*env)->GetArrayLength(env, source);
  jbyte* bytes = (*env)->GetByteArrayElements(env, source, NULL);
  if (bytes == NULL) return NULL;
  const uint32_t* records = NULL;
  int64_t count = t3_highlights_tokenize((const uint8_t*)bytes, (size_t)length, (uint8_t)language, &records);
  (*env)->ReleaseByteArrayElements(env, source, bytes, JNI_ABORT);
  if (count < 0 || count > INT32_MAX) return NULL;
  jintArray result = (*env)->NewIntArray(env, (jsize)count);
  if (result != NULL && count > 0) {
    (*env)->SetIntArrayRegion(env, result, 0, (jsize)count, (const jint*)records);
  }
  return result;
}
