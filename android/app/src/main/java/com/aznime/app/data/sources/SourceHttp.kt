package com.aznime.app.data.sources

import java.io.ByteArrayOutputStream
import java.io.IOException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import okhttp3.*

class SourceException(message: String, val status: Int = 0) : IOException(message)

private class SourcePolicy(val permits: (HttpUrl) -> Boolean)

/** Public provider traffic. No AzNime endpoint, credential or browser execution is involved. */
class SourceHttp(private val client: OkHttpClient) {
    private val slots = Semaphore(4)
    private val checkedClient =
        client
            .newBuilder()
            .addNetworkInterceptor { chain ->
                val policy = chain.request().tag(SourcePolicy::class.java)
                if (policy != null && !policy.permits(chain.request().url))
                    throw SourceException("Pengalihan sumber tidak diizinkan.")
                chain.proceed(chain.request())
            }
            .build()

    suspend fun text(
        url: HttpUrl,
        referer: String? = null,
        permits: ((HttpUrl) -> Boolean)? = null,
    ): String =
        slots.withPermit {
            if (permits != null && !permits(url))
                throw SourceException("Rute sumber tidak diizinkan.")
            val builder =
                Request.Builder().url(url).header("Accept", "text/html,application/xml;q=0.9")
            permits?.let { builder.tag(SourcePolicy::class.java, SourcePolicy(it)) }
            referer?.let { builder.header("Referer", it) }
            val call = checkedClient.newCall(builder.build())
            suspendCancellableCoroutine { continuation ->
                continuation.invokeOnCancellation { call.cancel() }
                call.enqueue(
                    object : Callback {
                        override fun onFailure(call: Call, e: IOException) {
                            if (continuation.isActive) continuation.resumeWithException(e)
                        }

                        override fun onResponse(call: Call, response: Response) {
                            try {
                                val text =
                                    response.use {
                                        if (!it.isSuccessful)
                                            throw SourceException(
                                                "Sumber anime menolak permintaan (${it.code}).",
                                                it.code,
                                            )
                                        val body =
                                            it.body
                                                ?: throw SourceException("Respons sumber kosong.")
                                        val maximum = 10 * 1024 * 1024
                                        if (body.contentLength() > maximum)
                                            throw SourceException("Respons sumber terlalu besar.")
                                        val output = ByteArrayOutputStream()
                                        body.byteStream().use { stream ->
                                            val buffer = ByteArray(8192)
                                            while (true) {
                                                val read = stream.read(buffer)
                                                if (read < 0) break
                                                if (output.size() + read > maximum)
                                                    throw SourceException(
                                                        "Respons sumber terlalu besar."
                                                    )
                                                output.write(buffer, 0, read)
                                            }
                                        }
                                        output.toString(Charsets.UTF_8.name())
                                    }
                                if (
                                    text.contains("cf-chl-", true) ||
                                        text.contains("Checking your browser", true) ||
                                        text.contains("<title>Just a moment", true)
                                )
                                    throw SourceException(
                                        "Sumber anime meminta verifikasi browser. Coba sumber lain.",
                                        403,
                                    )
                                if (continuation.isActive) continuation.resume(text)
                            } catch (e: Exception) {
                                if (continuation.isActive) continuation.resumeWithException(e)
                            }
                        }
                    }
                )
            }
        }
}
