package app.locat.android;

public final class ServerAddressTest {
    public static void main(String[] args) {
        check(" example.org/ ", "https://example.org");
        check("HTTPS://example.org:9443/", "https://example.org:9443");
        check("http://192.168.1.12:8787", "http://192.168.1.12:8787");
        check("https://[::1]:8080", "https://[::1]:8080");
        for (String bad : new String[]{"", "http://", "ftp://host", "a b", "host:0", "host:65536",
                "host:", "user@host", "host/messages", "host?token=abc", "host#fragment"}) {
            try {
                ServerAddress.normalize(bad);
                throw new AssertionError(bad);
            } catch (IllegalArgumentException expected) { }
        }
    }
    private static void check(String input, String expected) {
        if (!ServerAddress.normalize(input).equals(expected)) throw new AssertionError(input);
    }
}
