package com.aznime.app

import com.aznime.app.web.PublicNetwork
import java.net.InetAddress
import org.junit.Assert.*
import org.junit.Test

class PublicNetworkPolicyTest {
    @Test fun rejectsNonPublicAddressesAndPrivateNetworks() {
        for (value in listOf("127.0.0.1", "10.0.0.1", "172.16.2.3", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fc00::1", "fe80::1"))
            assertTrue(value, PublicNetwork.privateAddress(InetAddress.getByName(value)))
        assertFalse(PublicNetwork.privateAddress(InetAddress.getByName("1.1.1.1")))
    }
    @Test fun publicTransportCannotCallAccountServicesOrLocalResources() {
        for (value in listOf("file:///etc/passwd", "http://nimegami.id/", "https://user:pass@nimegami.id/", "https://aznime.com/api/mobile/v1/me", "https://test.supabase.co/rest/v1/users", "https://test.upstash.io/", "https://appassets.androidplatform.net/index.html", "https://localhost/", "https://nimegami.id:444/")) {
            assertTrue(value, runCatching { PublicNetwork.url(value) }.isFailure)
        }
        assertEquals("nimegami.id", PublicNetwork.url("https://nimegami.id/anime/").host)
    }
}
