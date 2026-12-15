package com.aznime.app.data

import android.content.Context
import android.security.keystore.*
import android.util.Base64
import androidx.datastore.preferences.core.*
import androidx.datastore.preferences.preferencesDataStore
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import java.security.KeyStore
import java.util.UUID
import javax.crypto.*
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*

private val Context.store by preferencesDataStore("aznime")

data class LocalSettings(
    val ready: Boolean = false,
    val accepted: Boolean = false,
    val onboarded: Boolean = false,
    val guest: Boolean = false,
    val token: String? = null,
    val user: User? = null,
    val preferences: PushPreferences = PushPreferences(),
    val adult: Boolean = false,
    val saveHistory: Boolean = true,
    val reduceMotion: Boolean = false,
)

internal fun MutablePreferences.clearLoginFlow() {
    remove(booleanPreferencesKey("accepted"))
    remove(booleanPreferencesKey("onboarded"))
    remove(booleanPreferencesKey("adult"))
    remove(stringPreferencesKey("session"))
    remove(longPreferencesKey("expiresAt"))
    remove(stringPreferencesKey("user"))
    remove(stringPreferencesKey("push"))
    this[booleanPreferencesKey("guest")] = false
}

class LocalStore(context: Context, scope: CoroutineScope) {
    private val data = context.applicationContext.store
    private val gson = Gson()
    private val state = MutableStateFlow(LocalSettings())
    val settings = state.asStateFlow()
    val token
        get() = settings.value.token

    init {
        scope.launch {
            data.data
                .catch { emit(emptyPreferences()) }
                .collect { p ->
                    val token =
                        p[stringPreferencesKey("session")]
                            ?.takeIf {
                                (p[longPreferencesKey("expiresAt")] ?: 0) >
                                    System.currentTimeMillis()
                            }
                            ?.let { decrypt(it) }
                    val user =
                        p[stringPreferencesKey("user")]?.let {
                            runCatching { gson.fromJson(it, User::class.java) }.getOrNull()
                        }
                    val prefs =
                        p[stringPreferencesKey("push")]?.let {
                            runCatching { gson.fromJson(it, PushPreferences::class.java) }
                                .getOrNull()
                        } ?: PushPreferences()
                    state.value =
                        LocalSettings(
                            true,
                            p[booleanPreferencesKey("accepted")] == true,
                            p[booleanPreferencesKey("onboarded")] == true,
                            p[booleanPreferencesKey("guest")] == true,
                            token,
                            if (token != null) user else null,
                            prefs,
                            p[booleanPreferencesKey("adult")] == true,
                            p[booleanPreferencesKey("saveHistory")] != false,
                            p[booleanPreferencesKey("reduceMotion")] == true,
                        )
                }
        }
    }

    suspend fun accept() {
        data.edit { it[booleanPreferencesKey("accepted")] = true }
    }

    suspend fun onboardingDone() {
        data.edit { it[booleanPreferencesKey("onboarded")] = true }
    }

    suspend fun preference(name: String, value: Boolean) {
        require(name in setOf("adult", "saveHistory", "reduceMotion"))
        data.edit { it[booleanPreferencesKey(name)] = value }
    }

    suspend fun session(r: LoginResult) {
        val encrypted = encrypt(r.token)
        data.edit {
            it[stringPreferencesKey("session")] = encrypted
            it[longPreferencesKey("expiresAt")] = r.expiresAt
            it[stringPreferencesKey("user")] = gson.toJson(r.user)
            it[stringPreferencesKey("push")] = gson.toJson(PushPreferences())
            it[booleanPreferencesKey("guest")] = false
        }
    }

    suspend fun logout() {
        data.edit { it.clearLoginFlow() }
    }

    suspend fun push(p: PushPreferences) {
        data.edit { it[stringPreferencesKey("push")] = gson.toJson(p) }
    }

    suspend fun installationId(): String {
        var id = ""
        data.edit { p ->
            id = p[stringPreferencesKey("installation")] ?: UUID.randomUUID().toString()
            p[stringPreferencesKey("installation")] = id
        }
        return id
    }

    private fun owner() = settings.value.user?.id ?: "guest"

    suspend fun history(ownerId: String = owner()): List<History> {
        val raw =
            data.data.first()[stringPreferencesKey("history:" + ownerId)] ?: return emptyList()
        return runCatching {
                gson.fromJson<List<History>>(raw, object : TypeToken<List<History>>() {}.type)
            }
            .getOrDefault(emptyList())
    }

    suspend fun history(items: List<History>, ownerId: String = owner()) {
        data.edit {
            it[stringPreferencesKey("history:" + ownerId)] =
                gson.toJson(
                    items
                        .distinctBy { e -> e.animeId }
                        .sortedByDescending { e -> e.updatedAt }
                        .take(100)
                )
        }
    }

    suspend fun record(item: History) {
        val key = stringPreferencesKey("history:" + owner())
        data.edit { p ->
            val old =
                p[key]?.let { raw ->
                    runCatching {
                            gson.fromJson<List<History>>(
                                raw,
                                object : TypeToken<List<History>>() {}.type,
                            )
                        }
                        .getOrNull()
                } ?: emptyList()
            p[key] =
                gson.toJson(
                    (listOf(item) + old.filterNot { it.animeId == item.animeId })
                        .sortedByDescending { it.updatedAt }
                        .take(100)
                )
        }
    }

    suspend fun position(id: String) = history().firstOrNull { it.episodeSlug == id }?.position ?: 0

    suspend fun inbox(): List<InboxItem> {
        val raw = data.data.first()[stringPreferencesKey("inbox:" + owner())] ?: return emptyList()
        return runCatching {
                gson.fromJson<List<InboxItem>>(raw, object : TypeToken<List<InboxItem>>() {}.type)
            }
            .getOrDefault(emptyList())
    }

    suspend fun addInbox(item: InboxItem, ownerId: String = owner()): Boolean {
        val key = stringPreferencesKey("inbox:" + ownerId)
        var inserted = false
        data.edit { p ->
            val old =
                p[key]?.let { raw ->
                    runCatching {
                            gson.fromJson<List<InboxItem>>(
                                raw,
                                object : TypeToken<List<InboxItem>>() {}.type,
                            )
                        }
                        .getOrNull()
                } ?: emptyList()
            if (old.none { it.id == item.id }) {
                p[key] = gson.toJson((listOf(item) + old).take(100))
                inserted = true
            }
        }
        return inserted
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey("aznime-session", null) as? SecretKey)?.let {
            return it
        }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            .apply {
                init(
                    KeyGenParameterSpec.Builder(
                            "aznime-session",
                            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
                        )
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .build()
                )
            }
            .generateKey()
    }

    private fun encrypt(v: String): String {
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        return Base64.encodeToString(c.iv + c.doFinal(v.toByteArray()), Base64.NO_WRAP)
    }

    private fun decrypt(v: String): String? =
        runCatching {
                val b = Base64.decode(v, Base64.NO_WRAP)
                require(b.size > 28)
                val c =
                    Cipher.getInstance("AES/GCM/NoPadding").apply {
                        init(
                            Cipher.DECRYPT_MODE,
                            key(),
                            GCMParameterSpec(128, b.copyOfRange(0, 12)),
                        )
                    }
                String(c.doFinal(b.copyOfRange(12, b.size)))
            }
            .getOrNull()
}
