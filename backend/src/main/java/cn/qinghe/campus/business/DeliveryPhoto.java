package cn.qinghe.campus.business;

import cn.qinghe.campus.api.ApiException;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Base64;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;

final class DeliveryPhoto {
    private static final String PREFIX="data:image/jpeg;base64,";
    private static final int INPUT_LIMIT=500_000;
    private DeliveryPhoto(){}

    static byte[] jpeg(String image){
        if(image==null||!image.startsWith(PREFIX)||image.length()>667_000)throw invalid();
        try {
            byte[] raw=Base64.getDecoder().decode(image.substring(PREFIX.length()));
            if(raw.length>INPUT_LIMIT)throw invalid();
            try(var stream=new MemoryCacheImageInputStream(new ByteArrayInputStream(raw))){
                var readers=ImageIO.getImageReaders(stream);
                if(!readers.hasNext())throw invalid();
                var reader=readers.next();
                try {
                    if(!reader.getFormatName().equalsIgnoreCase("jpeg"))throw invalid();
                    reader.setInput(stream,true,true);
                    if(reader.getWidth(0)>1600||reader.getHeight(0)>1600)throw invalid();
                    var output=new ByteArrayOutputStream();
                    if(!ImageIO.write(reader.read(0),"jpeg",output)||output.size()>INPUT_LIMIT)throw invalid();
                    return output.toByteArray();
                }finally{reader.dispose();}
            }
        }catch(IOException|IllegalArgumentException error){throw invalid();}
    }

    private static ApiException invalid(){return new ApiException(422,"请重新拍摄清晰的送达照片（JPEG，500 KB 以内）");}
}
