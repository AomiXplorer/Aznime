package com.aznime.app.ui

import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp

@Composable
fun SettingsScreen(vm: MainViewModel) {
    val s by vm.settings.collectAsStateWithLifecycle()
    val context = LocalContext.current
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
        PageTitle("Pengaturan", "Sesuaikan pengalaman menontonmu.")
        ListItem(headlineContent = { Text("Sembunyikan NSFW") },
            supportingContent = { Text("Sembunyikan judul yang ditandai Hentai, NSFW, atau 18+.") },
            leadingContent = { Icon(Icons.Default.VisibilityOff, null) },
            trailingContent = { Switch(!s.adult, { vm.preference("adult", !it) }) })
        ListItem(headlineContent = { Text("Simpan riwayat otomatis") },
            supportingContent = { Text("Catat tontonan dan posisi terakhir saat menonton.") },
            leadingContent = { Icon(Icons.Default.History, null) },
            trailingContent = { Switch(s.saveHistory, { vm.preference("saveHistory", it) }) })
        ListItem(headlineContent = { Text("Kurangi animasi") },
            supportingContent = { Text("Kurangi gerakan dan hentikan pergantian banner otomatis.") },
            leadingContent = { Icon(Icons.Default.Animation, null) },
            trailingContent = { Switch(s.reduceMotion, { vm.preference("reduceMotion", it) }) })
        HorizontalDivider(Modifier.padding(20.dp), color = Surface)
        ListItem(headlineContent = { Text("Credit") }, supportingContent = { Text("Tim dan promoter AzNime") },
            leadingContent = { Icon(Icons.Default.PeopleOutline, null) },
            modifier = Modifier.clickable { openWeb(context, "https://aznime.com/credit") })
        ListItem(headlineContent = { Text("Kebijakan privasi") }, leadingContent = { Icon(Icons.Default.PrivacyTip, null) },
            modifier = Modifier.clickable { openWeb(context, "https://aznime.com/privacy") })
        ListItem(headlineContent = { Text("Pembaruan aplikasi") }, supportingContent = { Text("Versi ${com.aznime.app.BuildConfig.VERSION_NAME} · GitHub Releases") },
            leadingContent = { Icon(Icons.Default.SystemUpdate, null) },
            modifier = Modifier.clickable { openWeb(context, "https://github.com/AomiXplorer/Aznime/releases") })
        TextButton(onClick = { vm.preference("adult", false); vm.preference("saveHistory", true); vm.preference("reduceMotion", false) }, modifier = Modifier.padding(horizontal = 12.dp)) { Text("Kembalikan ke bawaan") }
    }
}
