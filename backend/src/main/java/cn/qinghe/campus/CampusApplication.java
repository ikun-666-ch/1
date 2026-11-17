package cn.qinghe.campus;

import com.fasterxml.jackson.databind.cfg.CoercionAction;
import com.fasterxml.jackson.databind.cfg.CoercionInputShape;
import com.fasterxml.jackson.databind.type.LogicalType;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.autoconfigure.jackson.Jackson2ObjectMapperBuilderCustomizer;
import org.springframework.context.annotation.Bean;

@SpringBootApplication
public class CampusApplication {
    public static void main(String[] args) { SpringApplication.run(CampusApplication.class,args); }
    @Bean Jackson2ObjectMapperBuilderCustomizer strictStrings() {
        return builder -> builder.postConfigurer(mapper -> {
            var config=mapper.coercionConfigFor(LogicalType.Textual);
            for (var shape : new CoercionInputShape[]{CoercionInputShape.Integer,CoercionInputShape.Float,CoercionInputShape.Boolean})
                config.setCoercion(shape,CoercionAction.Fail);
            for(var shape : new CoercionInputShape[]{CoercionInputShape.String,CoercionInputShape.Float,CoercionInputShape.Boolean})
                mapper.coercionConfigFor(LogicalType.Integer).setCoercion(shape,CoercionAction.Fail);
            for(var shape : new CoercionInputShape[]{CoercionInputShape.String,CoercionInputShape.Integer,CoercionInputShape.Float})
                mapper.coercionConfigFor(LogicalType.Boolean).setCoercion(shape,CoercionAction.Fail);
        });
    }
}
