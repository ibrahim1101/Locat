package app.locat.android;

import java.net.URI;
import java.util.Locale;

/** Manual connections use a server origin, so chat routes cannot inherit a stale path. */
final class ServerAddress {
    private ServerAddress() {}

    static String normalize(String input) {
        String value = input.trim();
        URI uri = URI.create(value.contains("://") ? value : "https://" + value);
        String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
        if (!("https".equals(scheme) || "http".equals(scheme))
                || uri.getHost() == null || uri.getUserInfo() != null
                || uri.getPort() == 0 || uri.getPort() > 65535
                || uri.getRawAuthority().endsWith(":")
                || uri.getRawQuery() != null || uri.getRawFragment() != null
                || !uri.getRawPath().matches("/*")) {
            throw new IllegalArgumentException("Expected a server origin");
        }
        return scheme + "://" + uri.getRawAuthority();
    }
}
