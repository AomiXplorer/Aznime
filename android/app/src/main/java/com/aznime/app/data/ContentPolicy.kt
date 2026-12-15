package com.aznime.app.data

object ContentPolicy {
    private val explicit = Regex("(?:^|[^a-z0-9])(?:hentai|nsfw|manhwa[- ]?18|18\\+)(?:$|[^a-z0-9])", RegexOption.IGNORE_CASE)
    fun adult(vararg labels: String): Boolean = labels.any { explicit.containsMatchIn(it) }
    fun visible(card: AnimeCard, allowAdult: Boolean): Boolean = allowAdult ||
        !adult(card.id.orEmpty(), card.title, card.type.orEmpty())
}
