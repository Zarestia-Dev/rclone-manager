package com.rclone.manager

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RcloneSafBridgeTest {
  @Test fun wrapsPlainQueries() {
    assertEquals("*holiday*", containsGlob("holiday"))
    assertEquals("*IMG 2024.jpg*", containsGlob("IMG 2024.jpg"))
  }

  @Test fun escapesGlobCharacters() {
    assertEquals("*a\\*b\\?c*", containsGlob("a*b?c"))
    assertEquals("*\\[draft\\] \\{v2\\}*", containsGlob("[draft] {v2}"))
    assertEquals("*back\\\\slash*", containsGlob("back\\slash"))
  }

  @Test fun joinsPathsOntoAnFs() {
    assertEquals("drive:docs/a", joinFs("drive:", "docs/a"))
    assertEquals("drive:base/docs", joinFs("drive:base", "docs"))
    assertEquals("nas:/", joinFs("nas:/", ""))
    assertEquals("nas:/srv", joinFs("nas:/", "srv"))
    assertEquals("drive:", joinFs("drive:", ""))
  }

  @Test fun namesSharedStorageAndSdCardsForTheSystem() {
    assertEquals("primary:", externalStorageDocumentId("/storage/emulated/0"))
    assertEquals("primary:", externalStorageDocumentId("/sdcard/"))
    assertEquals("primary:Download/My files", externalStorageDocumentId("/storage/emulated/0/Download/My files/"))
    assertEquals("1A2B-3C4D:Music", externalStorageDocumentId("/storage/1A2B-3C4D/Music"))
  }

  @Test fun otherPathsAreNotInSharedStorage() {
    assertNull(externalStorageDocumentId("/data/user/0/com.rclone.manager"))
    assertNull(externalStorageDocumentId("/sdcard2/x"))
    assertNull(externalStorageDocumentId("/storage/emulated"))
    assertNull(externalStorageDocumentId(""))
  }
}
