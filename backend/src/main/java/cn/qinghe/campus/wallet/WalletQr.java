package cn.qinghe.campus.wallet;

import cn.qinghe.campus.api.ApiException;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Base64;
import java.util.Locale;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;

final class WalletQr {
    private WalletQr() {}

    static String normalize(String image) {
        int comma = image.indexOf(',');
        if (comma < 0 || !(image.startsWith("data:image/png;base64,") || image.startsWith("data:image/jpeg;base64,")))
            throw invalid();
        try {
            byte[] bytes = Base64.getDecoder().decode(image.substring(comma+1));
            if (bytes.length > 200_000) throw invalid();
            try (var stream = new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))) {
                var readers = ImageIO.getImageReaders(stream);
                if (!readers.hasNext()) throw invalid();
                var reader = readers.next();
                try {
                    reader.setInput(stream, true, true);
                    String format = reader.getFormatName().toLowerCase(Locale.ROOT);
                    if (!format.equals("png") && !format.equals("jpeg")) throw invalid();
                    int width = reader.getWidth(0), height = reader.getHeight(0);
                    if (width < 80 || height < 80 || width > 1400 || height > 1400) throw invalid();
                    var output = new ByteArrayOutputStream();
                    if (!ImageIO.write(reader.read(0), format, output) || output.size()>200_000) throw invalid();
                    return "data:image/"+format+";base64,"+Base64.getEncoder().encodeToString(output.toByteArray());
                } finally {
                    reader.dispose();
                }
            }
        } catch (IOException | IllegalArgumentException exception) {
            throw invalid();
        }
    }

    private static ApiException invalid() {
        return new ApiException(422,"请上传 200 KB 以内、边长 80 至 1400 像素的 PNG 或 JPG 收款码");
    }
}
