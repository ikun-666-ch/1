package cn.qinghe.campus.api;

import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.HexFormat;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

final class AccountPasswords {
    private static final HexFormat HEX = HexFormat.of();
    private static final String DUMMY_HASH = "00000000000000000000000000000000$" + "0".repeat(64);

    private static final SecureRandom RANDOM = new SecureRandom();

    private AccountPasswords() {}

    static String encode(String password) {
        byte[] salt = new byte[16];
        RANDOM.nextBytes(salt);
        return HEX.formatHex(salt)+"$"+HEX.formatHex(derive(password,salt));
    }

    static boolean matches(String password, String stored) {
        // Derive a key for unknown usernames as well.
        String hash = stored == null ? DUMMY_HASH : stored;
        byte[] actual = derive(password,HEX.parseHex(hash.substring(0,32)));
        return MessageDigest.isEqual(actual,HEX.parseHex(hash.substring(33))) && stored != null;
    }

    private static byte[] derive(String password, byte[] salt) {
        var spec = new PBEKeySpec(password.toCharArray(),salt,600_000,256);
        try {
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Password hashing is unavailable", e);
        } finally {
            spec.clearPassword();
        }
    }
}
